import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as cancelRoute } from "@/app/api/staff/order-items/[id]/cancel/route";
import { PATCH as kitchenStatus } from "@/app/api/kitchen/order-items/[id]/status/route";
import { GET as kitchenQueue } from "@/app/api/kitchen/orders/route";
import { GET as guestOrder } from "@/app/api/guest/orders/[id]/route";
import { POST as placeRoute } from "@/app/api/guest/orders/route";
import { POST as guestRequest } from "@/app/api/guest/service-requests/route";
import { GET as adminOrders } from "@/app/api/admin/orders/route";
import { GET as adminOrder } from "@/app/api/admin/orders/[id]/route";
import { db } from "@/server/db";
import { hotelDayRange } from "@/server/admin-orders";
import { guestCookie, makeHotel, makeMenu, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

async function setup() {
  const hotel = await makeHotel();
  const { table, qr } = await makeTable(hotel.id);
  const session = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: table.id, qrTokenId: qr.id } });
  const menu = await makeMenu(hotel.id);
  const guest = guestCookie(session.id, qr.id);
  const { order } = await (
    await placeRoute(
      request("/api/guest/orders", {
        cookie: guest,
        body: {
          idempotencyKey: "cancel-test-1",
          lines: [
            { menuItemId: menu.simple.id, quantity: 1 },
            { menuItemId: menu.pizza.id, quantity: 1, optionValueIds: [menu.ids.regular] },
          ],
        },
      }),
      {},
    )
  ).json();
  const waiter = await makeStaff(hotel.id, "waiter");
  const kitchen = await makeStaff(hotel.id, "kitchen");
  const manager = await makeStaff(hotel.id, "manager");
  return { hotel, order, guest, waiter, kitchen, manager, wc: staffCookie(waiter), kc: staffCookie(kitchen), mc: staffCookie(manager) };
}

const cancel = (cookie: string, itemId: string, body: unknown) =>
  cancelRoute(request(`/api/staff/order-items/${itemId}/cancel`, { cookie, body }), params({ id: itemId }));
const version = async (id: string) => (await db.orderItem.findUniqueOrThrow({ where: { id } })).version;

describe("guests cannot cancel", () => {
  it("there is no guest cancel endpoint (only a request to staff)", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f === "route.ts") files.push(p);
      }
    };
    walk(join(process.cwd(), "src/app/api/guest"));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => /cancel/i.test(f))).toEqual([]);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/cancelOrderItem|changeItemStatus|orderItem\.update/);
    }
  });

  it("the guest UI never calls a cancel or status endpoint", () => {
    const dir = join(process.cwd(), "src/app/t/[token]");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src).not.toMatch(/\/api\/staff\/|\/api\/kitchen\/|\/cancel["'`]/);
    }
  });

  it("a guest cookie is refused by the staff cancel and status endpoints", async () => {
    const { guest, order } = await setup();
    const itemId = order.items[0].id;
    expect((await cancel(guest, itemId, { reason: "changed my mind", expectedVersion: 0 })).status).toBe(401);
    const status = await kitchenStatus(request(`/api/kitchen/order-items/${itemId}/status`, { method: "PATCH", cookie: guest, body: { status: "rejected", expectedVersion: 0, reason: "x" } }), params({ id: itemId }));
    expect(status.status).toBe(401);
    expect((await db.orderItem.findUniqueOrThrow({ where: { id: itemId } })).status).toBe("queued");
  });
});

describe("staff cancellation", () => {
  it("waiter cancels with a reason: actor, time, event, audit, totals and guest view all update", async () => {
    const { wc, waiter, order, guest } = await setup();
    const itemId = order.items[1].id; // pizza 400
    const res = await cancel(wc, itemId, { reason: "Guest changed their mind", expectedVersion: 0 });
    expect(res.status).toBe(200);

    const item = await db.orderItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(item).toMatchObject({ status: "cancelled", cancellationReason: "Guest changed their mind", cancelledById: waiter.userId });
    expect(item.cancelledAt).toBeTruthy();
    const event = await db.orderItemStatusEvent.findFirstOrThrow({ where: { orderItemId: itemId, toStatus: "cancelled" } });
    expect(event).toMatchObject({ fromStatus: "queued", actorUserId: waiter.userId, reason: "Guest changed their mind" });
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "order_item.cancel" } });
    expect(log).toMatchObject({ actorUserId: waiter.userId, entityId: itemId });

    const o = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(o.total.toFixed(2)).toBe("105.00"); // only the 100 soup + 5% left

    const g = await (await guestOrder(request(`/api/guest/orders/${order.id}`, { cookie: guest }), params({ id: order.id }))).json();
    expect(g.order.items[1]).toMatchObject({ status: "cancelled", cancellationReason: "Guest changed their mind" });
    expect(JSON.stringify(g)).not.toContain(waiter.userId);
  });

  it("removes the item from the kitchen queue and tells the kitchen", async () => {
    const { wc, kc, order } = await setup();
    await cancel(wc, order.items[1].id, { reason: "Ordered twice", expectedVersion: 0 });
    const q = await (await kitchenQueue(request("/api/kitchen/orders", { cookie: kc }), {})).json();
    expect(q.tickets[0].items.map((i: { name: string }) => i.name)).toEqual(["Soup"]);
    expect(q.cancellations[0]).toMatchObject({ name: "Pizza", tableLabel: "T1", reason: "Ordered twice", fromStatus: "queued" });
  });

  it("cancelling every item cancels the order and the ticket leaves the kitchen", async () => {
    const { wc, kc, order } = await setup();
    for (const i of order.items) await cancel(wc, i.id, { reason: "Guest left", expectedVersion: 0 });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("cancelled");
    const q = await (await kitchenQueue(request("/api/kitchen/orders", { cookie: kc }), {})).json();
    expect(q.tickets).toHaveLength(0);
  });

  it("requires a reason", async () => {
    const { wc, order } = await setup();
    expect((await cancel(wc, order.items[0].id, { expectedVersion: 0 })).status).toBe(400);
    expect((await cancel(wc, order.items[0].id, { reason: "  ", expectedVersion: 0 })).status).toBe(400);
  });

  it("kitchen staff cannot cancel; managers can", async () => {
    const { kc, mc, order } = await setup();
    expect((await cancel(kc, order.items[0].id, { reason: "No", expectedVersion: 0 })).status).toBe(403);
    expect((await cancel(mc, order.items[0].id, { reason: "Manager decision", expectedVersion: 0 })).status).toBe(200);
  });

  it("items already cooking need explicit confirmation", async () => {
    const { wc, kc, order } = await setup();
    const itemId = order.items[0].id;
    for (const status of ["accepted", "cooking"]) {
      await kitchenStatus(request(`/x`, { method: "PATCH", cookie: kc, body: { status, expectedVersion: await version(itemId) } }), params({ id: itemId }));
    }
    const first = await cancel(wc, itemId, { reason: "Guest in a hurry", expectedVersion: await version(itemId) });
    expect(first.status).toBe(409);
    expect((await first.json()).error.code).toBe("CONFIRM_REQUIRED");
    const second = await cancel(wc, itemId, { reason: "Guest in a hurry", expectedVersion: await version(itemId), confirmInProgress: true });
    expect(second.status).toBe(200);
    const event = await db.orderItemStatusEvent.findFirstOrThrow({ where: { orderItemId: itemId, toStatus: "cancelled" } });
    expect(event.fromStatus).toBe("cooking");
  });

  it("served items cannot be cancelled; cancelled items cannot be cancelled twice", async () => {
    const { wc, order } = await setup();
    const [a, b] = order.items;
    await db.orderItem.update({ where: { id: a.id }, data: { status: "served" } });
    const served = await cancel(wc, a.id, { reason: "Too late", expectedVersion: 0 });
    expect(served.status).toBe(409);
    expect((await served.json()).error.code).toBe("NOT_CANCELLABLE");
    await cancel(wc, b.id, { reason: "First", expectedVersion: 0 });
    expect((await cancel(wc, b.id, { reason: "Second", expectedVersion: 1 })).status).toBe(409);
  });

  it("stale version is refused", async () => {
    const { wc, order } = await setup();
    const res = await cancel(wc, order.items[0].id, { reason: "Old screen", expectedVersion: 7 });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("STALE_VERSION");
  });

  it("resolves the guest's cancel request for that item", async () => {
    const { wc, order, guest } = await setup();
    const itemId = order.items[0].id;
    await guestRequest(request("/api/guest/service-requests", { cookie: guest, body: { type: "cancel_item", orderItemId: itemId } }), {});
    await cancel(wc, itemId, { reason: "As requested", expectedVersion: 0 });
    const r = await db.serviceRequest.findFirstOrThrow({ where: { type: "cancel_item" } });
    expect(r.status).toBe("resolved");
    expect(await db.serviceRequestEvent.count({ where: { requestId: r.id, toStatus: "resolved" } })).toBe(1);
  });

  it("cannot cancel another hotel's item", async () => {
    const { order } = await setup();
    const other = await makeHotel("Other");
    const otherWaiter = staffCookie(await makeStaff(other.id, "waiter"));
    expect((await cancel(otherWaiter, order.items[0].id, { reason: "Nope", expectedVersion: 0 })).status).toBe(404);
  });
});

describe("manager order history", () => {
  it("lists today's orders with a summary and shows the full audit trail", async () => {
    const { wc, mc, order, waiter } = await setup();
    await cancel(wc, order.items[1].id, { reason: "Guest changed their mind", expectedVersion: 0 });
    const list = await (await adminOrders(request("/api/admin/orders", { cookie: mc }), {})).json();
    expect(list.summary).toMatchObject({ orders: 1, cancelledItems: 1, revenue: "105.00" });
    expect(list.orders[0]).toMatchObject({ orderNumber: 1, tableLabel: "T1", cancelledCount: 1 });

    const detail = await (await adminOrder(request(`/api/admin/orders/${order.id}`, { cookie: mc }), params({ id: order.id }))).json();
    const pizza = detail.order.items[1];
    expect(pizza).toMatchObject({ status: "cancelled", cancelledBy: waiter.name, cancellationReason: "Guest changed their mind" });
    expect(pizza.events.map((e: { to: string }) => e.to)).toEqual(["queued", "cancelled"]);
    expect(pizza.events[0].actor).toBe("Guest");
  });

  it("waiters cannot open the manager order history", async () => {
    const { wc } = await setup();
    expect((await adminOrders(request("/api/admin/orders", { cookie: wc }), {})).status).toBe(403);
  });

  it("computes the day range in the hotel's time zone", () => {
    const { start, end } = hotelDayRange("2026-12-04", "Asia/Kolkata");
    expect(start.toISOString()).toBe("2026-12-03T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-04T18:30:00.000Z");
    const ny = hotelDayRange("2026-03-08", "America/New_York"); // DST starts: 23-hour day
    expect((ny.end.getTime() - ny.start.getTime()) / 3600000).toBe(23);
  });
});
