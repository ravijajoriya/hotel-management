import { beforeEach, describe, expect, it } from "vitest";
import { GET as guestList, POST as guestCreate } from "@/app/api/guest/service-requests/route";
import { GET as staffList } from "@/app/api/staff/service-requests/route";
import { PATCH as staffAct } from "@/app/api/staff/service-requests/[id]/route";
import { GET as floor } from "@/app/api/staff/floor/route";
import { POST as placeRoute } from "@/app/api/guest/orders/route";
import { db } from "@/server/db";
import { guestCookie, makeHotel, makeMenu, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

async function setup() {
  const hotel = await makeHotel();
  const { table, qr } = await makeTable(hotel.id);
  const session = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: table.id, qrTokenId: qr.id } });
  const waiter = await makeStaff(hotel.id, "waiter");
  const kitchen = await makeStaff(hotel.id, "kitchen");
  return { hotel, table, session, guest: guestCookie(session.id, qr.id), waiter, wc: staffCookie(waiter), kc: staffCookie(kitchen) };
}

const create = (cookie: string, body: unknown, ip?: string) => guestCreate(request("/api/guest/service-requests", { cookie, body, ip }), {});
const act = (cookie: string, id: string, body: unknown) =>
  staffAct(request(`/api/staff/service-requests/${id}`, { method: "PATCH", cookie, body }), params({ id }));

describe("guest service requests", () => {
  it("creates a request linked to the session and table", async () => {
    const { guest, table, session } = await setup();
    const res = await create(guest, { type: "water" });
    expect(res.status).toBe(201);
    const row = await db.serviceRequest.findFirstOrThrow();
    expect(row).toMatchObject({ type: "water", status: "open", tableId: table.id, sessionId: session.id });
    expect(await db.serviceRequestEvent.count({ where: { requestId: row.id, toStatus: "open" } })).toBe(1);
  });

  it("de-duplicates rapid repeated taps while the request is unresolved", async () => {
    const { guest } = await setup();
    const results = await Promise.all([create(guest, { type: "waiter" }), create(guest, { type: "waiter" }), create(guest, { type: "waiter" })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(await db.serviceRequest.count()).toBe(1);
    // A different type is a new request.
    await create(guest, { type: "bill" });
    expect(await db.serviceRequest.count()).toBe(2);
  });

  it("allows a new request of the same type once the previous one is resolved", async () => {
    const { guest, wc } = await setup();
    const { request: r } = await (await create(guest, { type: "water" })).json();
    await act(wc, r.id, { action: "resolve", expectedVersion: 0 });
    expect((await create(guest, { type: "water" })).status).toBe(201);
  });

  it("rejects unknown types and requires a message for 'other'", async () => {
    const { guest } = await setup();
    expect((await create(guest, { type: "massage" })).status).toBe(400);
    expect((await create(guest, { type: "other" })).status).toBe(400);
    expect((await create(guest, { type: "other", message: "High chair please" })).status).toBe(201);
  });

  it("a cancel-item request must name an item from this session that isn't served", async () => {
    const { guest, hotel } = await setup();
    const menu = await makeMenu(hotel.id);
    const { order } = await (
      await placeRoute(request("/api/guest/orders", { cookie: guest, body: { idempotencyKey: "sr-order-1", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] } }), {})
    ).json();
    const itemId = order.items[0].id;
    expect((await create(guest, { type: "cancel_item" })).status).toBe(400);
    const ok = await create(guest, { type: "cancel_item", orderItemId: itemId, message: "Ordered twice" });
    expect(ok.status).toBe(201);
    const row = await db.serviceRequest.findFirstOrThrow({ where: { type: "cancel_item" } });
    expect(row.orderId).toBe(order.id);

    // An item from another table's session is not found.
    const { table: t2, qr: qr2 } = await makeTable(hotel.id, "T2");
    const s2 = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: t2.id, qrTokenId: qr2.id } });
    expect((await create(guestCookie(s2.id, qr2.id), { type: "cancel_item", orderItemId: itemId })).status).toBe(404);

    await db.orderItem.update({ where: { id: itemId }, data: { status: "served" } });
    await db.serviceRequest.deleteMany();
    expect((await create(guest, { type: "cancel_item", orderItemId: itemId })).status).toBe(409);
  });

  it("guests see only their own session's requests", async () => {
    const { guest, hotel } = await setup();
    await create(guest, { type: "cutlery" });
    const { table: t2, qr: qr2 } = await makeTable(hotel.id, "T2");
    const s2 = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: t2.id, qrTokenId: qr2.id } });
    const mine = await (await guestList(request("/api/guest/service-requests", { cookie: guest }), {})).json();
    const theirs = await (await guestList(request("/api/guest/service-requests", { cookie: guestCookie(s2.id, qr2.id) }), {})).json();
    expect(mine.requests).toHaveLength(1);
    expect(theirs.requests).toHaveLength(0);
  });
});

describe("staff handling", () => {
  it("open → acknowledged (with staff identity) → resolved (with time and note)", async () => {
    const { guest, wc, waiter } = await setup();
    const { request: r } = await (await create(guest, { type: "bill" })).json();

    const ack = await act(wc, r.id, { action: "acknowledge", expectedVersion: 0 });
    expect(ack.status).toBe(200);
    let row = await db.serviceRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({ status: "acknowledged", assignedToId: waiter.userId });
    expect(row.acknowledgedAt).toBeTruthy();

    expect((await act(wc, r.id, { action: "resolve", expectedVersion: 1, note: "Bill brought to table" })).status).toBe(200);
    row = await db.serviceRequest.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe("resolved");
    expect(row.resolvedAt).toBeTruthy();
    const events = await db.serviceRequestEvent.findMany({ where: { requestId: r.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.toStatus)).toEqual(["open", "acknowledged", "resolved"]);
    expect(events[2]).toMatchObject({ actorUserId: waiter.userId, note: "Bill brought to table" });
  });

  it("open requests stay visible until handled; resolved ones move to recent", async () => {
    const { guest, wc } = await setup();
    const { request: r } = await (await create(guest, { type: "cleaning" })).json();
    await act(wc, r.id, { action: "acknowledge", expectedVersion: 0 });
    let open = await (await staffList(request("/api/staff/service-requests", { cookie: wc }), {})).json();
    expect(open.requests).toHaveLength(1);
    expect(open.requests[0]).toMatchObject({ status: "acknowledged", assignedToMe: true, table: { label: "T1" } });

    await act(wc, r.id, { action: "resolve", expectedVersion: 1 });
    open = await (await staffList(request("/api/staff/service-requests", { cookie: wc }), {})).json();
    expect(open.requests).toHaveLength(0);
    const recent = await (await staffList(request("/api/staff/service-requests?scope=recent", { cookie: wc }), {})).json();
    expect(recent.requests).toHaveLength(1);
  });

  it("refuses illegal transitions, stale versions, and dismissing without a reason", async () => {
    const { guest, wc } = await setup();
    const { request: r } = await (await create(guest, { type: "water" })).json();
    expect((await act(wc, r.id, { action: "dismiss", expectedVersion: 0 })).status).toBe(400);
    expect((await act(wc, r.id, { action: "acknowledge", expectedVersion: 5 })).status).toBe(409);
    await act(wc, r.id, { action: "resolve", expectedVersion: 0 });
    const again = await act(wc, r.id, { action: "acknowledge", expectedVersion: 1 });
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("ILLEGAL_TRANSITION");
  });

  it("kitchen staff cannot handle requests; other hotels cannot see them", async () => {
    const { guest, kc } = await setup();
    const { request: r } = await (await create(guest, { type: "water" })).json();
    expect((await act(kc, r.id, { action: "acknowledge", expectedVersion: 0 })).status).toBe(403);
    const other = await makeHotel("Other");
    const otherWaiter = staffCookie(await makeStaff(other.id, "waiter"));
    expect((await act(otherWaiter, r.id, { action: "acknowledge", expectedVersion: 0 })).status).toBe(404);
    const list = await (await staffList(request("/api/staff/service-requests", { cookie: otherWaiter }), {})).json();
    expect(list.requests).toHaveLength(0);
  });

  it("floor snapshot shows seated tables with their orders and open requests", async () => {
    const { guest, wc, hotel } = await setup();
    const menu = await makeMenu(hotel.id);
    const placed = await placeRoute(request("/api/guest/orders", { cookie: guest, body: { idempotencyKey: "floor-order-1", lines: [{ menuItemId: menu.simple.id, quantity: 2 }] } }), {});
    expect(placed.status).toBe(201);
    await create(guest, { type: "waiter" });
    await makeTable(hotel.id, "T9"); // empty table
    const snap = await (await floor(request("/api/staff/floor", { cookie: wc }), {})).json();
    const t1 = snap.tables.find((t: { label: string }) => t.label === "T1");
    const t9 = snap.tables.find((t: { label: string }) => t.label === "T9");
    expect(t1).toMatchObject({ openRequests: 1, billTotal: "210.00" });
    expect(t1.orders[0].items[0]).toMatchObject({ name: "Soup", quantity: 2, status: "queued" });
    expect(t9.session).toBeNull();
    expect(snap.requests).toHaveLength(1);
  });
});
