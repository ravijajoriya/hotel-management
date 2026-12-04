import { beforeEach, describe, expect, it } from "vitest";
import { GET as kitchenQueue } from "@/app/api/kitchen/orders/route";
import { POST as acceptRoute } from "@/app/api/kitchen/orders/[id]/accept/route";
import { PATCH as kitchenStatus } from "@/app/api/kitchen/order-items/[id]/status/route";
import { POST as kitchenNote } from "@/app/api/kitchen/order-items/[id]/note/route";
import { PATCH as floorStatus } from "@/app/api/staff/order-items/[id]/status/route";
import { GET as guestOrder } from "@/app/api/guest/orders/[id]/route";
import { POST as placeRoute } from "@/app/api/guest/orders/route";
import { db } from "@/server/db";
import { guestCookie, makeHotel, makeMenu, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

async function setupWithOrder() {
  const hotel = await makeHotel();
  const { table, qr } = await makeTable(hotel.id);
  const session = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: table.id, qrTokenId: qr.id } });
  const menu = await makeMenu(hotel.id);
  const guest = guestCookie(session.id, qr.id);
  const res = await placeRoute(
    request("/api/guest/orders", {
      cookie: guest,
      body: {
        idempotencyKey: "kitchen-test-1",
        lines: [
          { menuItemId: menu.simple.id, quantity: 2, note: "Hot please" },
          { menuItemId: menu.pizza.id, quantity: 1, optionValueIds: [menu.ids.regular] },
        ],
      },
    }),
    {},
  );
  const { order } = await res.json();
  const kitchen = await makeStaff(hotel.id, "kitchen");
  const waiter = await makeStaff(hotel.id, "waiter");
  return { hotel, order, guest, kitchen, waiter, kc: staffCookie(kitchen), wc: staffCookie(waiter) };
}

const setStatus = (route: typeof kitchenStatus, cookie: string, itemId: string, body: unknown) =>
  route(request(`/api/x/${itemId}/status`, { method: "PATCH", cookie, body }), params({ id: itemId }));

async function version(itemId: string) {
  return (await db.orderItem.findUniqueOrThrow({ where: { id: itemId } })).version;
}

describe("kitchen queue", () => {
  it("new orders appear with everything the kitchen needs", async () => {
    const { kc, order } = await setupWithOrder();
    const res = await kitchenQueue(request("/api/kitchen/orders", { cookie: kc }), {});
    const { tickets } = await res.json();
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({ orderNumber: order.orderNumber, table: { label: "T1" } });
    const pizza = tickets[0].items.find((i: { name: string }) => i.name === "Pizza");
    expect(pizza).toMatchObject({ quantity: 1, allergens: ["gluten"], status: "queued" });
    expect(pizza.selectedOptions[0].value).toBe("Regular");
  });

  it("only kitchen-capable roles can read it, scoped to their hotel", async () => {
    const { wc } = await setupWithOrder();
    expect((await kitchenQueue(request("/api/kitchen/orders", { cookie: wc }), {})).status).toBe(403);
    const other = await makeHotel("Other");
    const otherKitchen = await makeStaff(other.id, "kitchen");
    const res = await kitchenQueue(request("/api/kitchen/orders", { cookie: staffCookie(otherKitchen) }), {});
    expect((await res.json()).tickets).toHaveLength(0);
  });
});

describe("item transitions", () => {
  it("queued → accepted → cooking → ready → served, each timestamped with an event, and the guest view follows", async () => {
    const { kc, wc, order, guest, kitchen } = await setupWithOrder();
    const itemId = order.items[0].id;

    for (const status of ["accepted", "cooking", "ready"]) {
      const res = await setStatus(kitchenStatus, kc, itemId, { status, expectedVersion: await version(itemId) });
      expect(res.status).toBe(200);
    }
    expect((await setStatus(floorStatus, wc, itemId, { status: "served", expectedVersion: await version(itemId) })).status).toBe(200);

    const item = await db.orderItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(item.status).toBe("served");
    expect(item.acceptedAt && item.cookingAt && item.readyAt && item.servedAt).toBeTruthy();
    const events = await db.orderItemStatusEvent.findMany({ where: { orderItemId: itemId }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.toStatus)).toEqual(["queued", "accepted", "cooking", "ready", "served"]);
    expect(events[1].actorUserId).toBe(kitchen.userId);

    // Other item still queued → order is in preparation.
    const g = await (await guestOrder(request(`/api/guest/orders/${order.id}`, { cookie: guest }), params({ id: order.id }))).json();
    expect(g.order.items[0].status).toBe("served");
    expect(g.order.status).toBe("in_preparation");
    const orderRow = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderRow.acceptedById).toBe(kitchen.userId);
    expect((await db.orderStatusEvent.findMany({ where: { orderId: order.id } })).map((e) => e.toStatus)).toEqual(["submitted", "accepted", "in_preparation"]);
  });

  it("rejects illegal transitions", async () => {
    const { kc, order } = await setupWithOrder();
    const itemId = order.items[0].id;
    const res = await setStatus(kitchenStatus, kc, itemId, { status: "ready", expectedVersion: 0 });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("ILLEGAL_TRANSITION");
  });

  it("kitchen cannot mark served; waiter cannot cook", async () => {
    const { kc, wc, order } = await setupWithOrder();
    const itemId = order.items[0].id;
    expect((await setStatus(kitchenStatus, wc, itemId, { status: "accepted", expectedVersion: 0 })).status).toBe(403);
    expect((await setStatus(floorStatus, kc, itemId, { status: "served", expectedVersion: 0 })).status).toBe(403);
    // Even through the kitchen route, "served" is refused.
    expect((await setStatus(kitchenStatus, kc, itemId, { status: "served", expectedVersion: 0 })).status).toBe(403);
  });

  it("stale version is refused (two cooks tapping at once)", async () => {
    const { kc, order } = await setupWithOrder();
    const itemId = order.items[0].id;
    const [a, b] = await Promise.all([
      setStatus(kitchenStatus, kc, itemId, { status: "accepted", expectedVersion: 0 }),
      setStatus(kitchenStatus, kc, itemId, { status: "accepted", expectedVersion: 0 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await db.orderItemStatusEvent.count({ where: { orderItemId: itemId, toStatus: "accepted" } })).toBe(1);
  });

  it("marking unavailable requires a reason; floor can send it back to the kitchen", async () => {
    const { kc, wc, order } = await setupWithOrder();
    const itemId = order.items[1].id;
    expect((await setStatus(kitchenStatus, kc, itemId, { status: "rejected", expectedVersion: 0 })).status).toBe(400);
    expect((await setStatus(kitchenStatus, kc, itemId, { status: "rejected", expectedVersion: 0, reason: "Out of dough" })).status).toBe(200);
    const rejected = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(rejected.total.toFixed(2)).toBe("210.00"); // rejected pizza no longer billed: 200 × 1.05

    expect((await setStatus(floorStatus, wc, itemId, { status: "queued", expectedVersion: await version(itemId) })).status).toBe(200);
    const back = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(back.total.toFixed(2)).toBe("630.00");
    const event = await db.orderItemStatusEvent.findFirstOrThrow({ where: { orderItemId: itemId, toStatus: "rejected" } });
    expect(event.reason).toBe("Out of dough");
  });

  it("accept ticket accepts all queued items once and records who accepted", async () => {
    const { kc, order, kitchen } = await setupWithOrder();
    const res = await acceptRoute(request(`/api/kitchen/orders/${order.id}/accept`, { method: "POST", cookie: kc }), params({ id: order.id }));
    expect(await res.json()).toEqual({ accepted: 2 });
    const items = await db.orderItem.findMany({ where: { orderId: order.id } });
    expect(items.every((i) => i.status === "accepted" && i.acceptedAt)).toBe(true);
    const o = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(o.status).toBe("accepted");
    expect(o.acceptedById).toBe(kitchen.userId);
    const again = await acceptRoute(request(`/api/kitchen/orders/${order.id}/accept`, { method: "POST", cookie: kc }), params({ id: order.id }));
    expect(again.status).toBe(409);
  });

  it("served items leave the kitchen queue; the ticket leaves when nothing is left to cook", async () => {
    const { kc, wc, order } = await setupWithOrder();
    await acceptRoute(request(`/api/kitchen/orders/${order.id}/accept`, { method: "POST", cookie: kc }), params({ id: order.id }));
    for (const item of order.items) {
      for (const status of ["cooking", "ready"]) await setStatus(kitchenStatus, kc, item.id, { status, expectedVersion: await version(item.id) });
      await setStatus(floorStatus, wc, item.id, { status: "served", expectedVersion: await version(item.id) });
    }
    const { tickets } = await (await kitchenQueue(request("/api/kitchen/orders", { cookie: kc }), {})).json();
    expect(tickets).toHaveLength(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("served");
  });

  it("kitchen note is staff-only", async () => {
    const { kc, order, guest } = await setupWithOrder();
    const itemId = order.items[0].id;
    const res = await kitchenNote(request(`/api/kitchen/order-items/${itemId}/note`, { cookie: kc, body: { kitchenNote: "Use the small pot", expectedVersion: 0 } }), params({ id: itemId }));
    expect(res.status).toBe(200);
    const text = await (await guestOrder(request(`/api/guest/orders/${order.id}`, { cookie: guest }), params({ id: order.id }))).text();
    expect(text).not.toContain("small pot");
  });

  it("cannot touch another hotel's items", async () => {
    const { order } = await setupWithOrder();
    const other = await makeHotel("Other");
    const otherKitchen = await makeStaff(other.id, "kitchen");
    const res = await setStatus(kitchenStatus, staffCookie(otherKitchen), order.items[0].id, { status: "accepted", expectedVersion: 0 });
    expect(res.status).toBe(404);
  });
});
