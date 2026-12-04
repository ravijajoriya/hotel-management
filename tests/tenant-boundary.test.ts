/**
 * Tenant boundaries: staff and guests of hotel A, holding valid sessions, try every
 * id-addressed endpoint with hotel B's ids. Each must answer 404 (no hint that the
 * record exists) and leave B's data untouched; list endpoints must never include B's rows.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { PATCH as patchCategory, DELETE as deleteCategory } from "@/app/api/admin/categories/[id]/route";
import { PUT as putItem, PATCH as patchItem, DELETE as deleteItem } from "@/app/api/admin/items/[id]/route";
import { POST as createItem } from "@/app/api/admin/items/route";
import { GET as adminMenu } from "@/app/api/admin/menu/route";
import { GET as adminOrder } from "@/app/api/admin/orders/[id]/route";
import { GET as adminOrders } from "@/app/api/admin/orders/route";
import { GET as adminStaff } from "@/app/api/admin/staff/route";
import { PATCH as patchStaff } from "@/app/api/admin/staff/[id]/route";
import { POST as resetPassword } from "@/app/api/admin/staff/[id]/password/route";
import { GET as adminTables } from "@/app/api/admin/tables/route";
import { PATCH as patchTable } from "@/app/api/admin/tables/[id]/route";
import { POST as issueQr, DELETE as revokeQr } from "@/app/api/admin/tables/[id]/qr/route";
import { GET as guestOrderGet } from "@/app/api/guest/orders/[id]/route";
import { POST as placeOrder, GET as guestOrders } from "@/app/api/guest/orders/route";
import { POST as guestRequest } from "@/app/api/guest/service-requests/route";
import { POST as kitchenNote } from "@/app/api/kitchen/order-items/[id]/note/route";
import { PATCH as kitchenStatus } from "@/app/api/kitchen/order-items/[id]/status/route";
import { POST as acceptTicket } from "@/app/api/kitchen/orders/[id]/accept/route";
import { GET as kitchenQueue } from "@/app/api/kitchen/orders/route";
import { GET as floor } from "@/app/api/staff/floor/route";
import { POST as cancelItem } from "@/app/api/staff/order-items/[id]/cancel/route";
import { PATCH as floorStatus } from "@/app/api/staff/order-items/[id]/status/route";
import { GET as staffRequests } from "@/app/api/staff/service-requests/route";
import { PATCH as actOnRequest } from "@/app/api/staff/service-requests/[id]/route";
import { POST as closeSession } from "@/app/api/staff/tables/[id]/close-session/route";
import { db } from "@/server/db";
import { guestCookie, makeHotel, makeMenu, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

type Handler = (req: ReturnType<typeof request>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

async function makeTenant(name: string, tableLabel: string) {
  const hotel = await makeHotel(name);
  const { table, qr } = await makeTable(hotel.id, tableLabel);
  const session = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: table.id, qrTokenId: qr.id } });
  const menu = await makeMenu(hotel.id);
  const guest = guestCookie(session.id, qr.id);
  const res = await placeOrder(
    request("/api/guest/orders", {
      cookie: guest,
      body: { idempotencyKey: `tenant-${name}-1`, lines: [{ menuItemId: menu.simple.id, quantity: 1 }, { menuItemId: menu.pizza.id, quantity: 1, optionValueIds: [menu.ids.regular] }] },
    }),
    {},
  );
  const { order } = await res.json();
  const { request: serviceRequest } = await (await guestRequest(request("/api/guest/service-requests", { cookie: guest, body: { type: "water" } }), {})).json();
  const admin = await makeStaff(hotel.id, "admin");
  const manager = await makeStaff(hotel.id, "manager");
  const waiter = await makeStaff(hotel.id, "waiter");
  const kitchen = await makeStaff(hotel.id, "kitchen");
  const memberships = await db.hotelMembership.findMany({ where: { hotelId: hotel.id } });
  return {
    hotel,
    table,
    qr,
    session,
    menu,
    guest,
    order,
    serviceRequest,
    staff: { admin, manager, waiter, kitchen },
    cookies: { admin: staffCookie(admin), manager: staffCookie(manager), waiter: staffCookie(waiter), kitchen: staffCookie(kitchen) },
    membershipIds: memberships.map((m) => m.id),
  };
}

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetDb();
  A = await makeTenant("Alpha Hotel", "A1");
  B = await makeTenant("Bravo Hotel", "B-ONLY-TABLE");
});

/** Snapshot of everything in hotel B that an attack could change. */
async function snapshotB() {
  const [items, order, table, qr, session, req, category, menuItems, memberships, users, audits] = await Promise.all([
    db.orderItem.findMany({ where: { orderId: B.order.id }, orderBy: { lineNumber: "asc" }, select: { status: true, version: true, kitchenNote: true } }),
    db.order.findUniqueOrThrow({ where: { id: B.order.id }, select: { status: true, version: true, acceptedById: true, total: true } }),
    db.diningTable.findUniqueOrThrow({ where: { id: B.table.id }, select: { label: true, isActive: true } }),
    db.qrToken.findMany({ where: { tableId: B.table.id }, select: { id: true, revokedAt: true } }),
    db.tableSession.findUniqueOrThrow({ where: { id: B.session.id }, select: { closedAt: true } }),
    db.serviceRequest.findUniqueOrThrow({ where: { id: B.serviceRequest.id }, select: { status: true, version: true } }),
    db.menuCategory.findUniqueOrThrow({ where: { id: B.menu.category.id }, select: { name: true, isActive: true } }),
    db.menuItem.findMany({ where: { hotelId: B.hotel.id }, orderBy: { name: "asc" }, select: { name: true, basePrice: true, isAvailable: true, isActive: true } }),
    db.hotelMembership.findMany({ where: { hotelId: B.hotel.id }, orderBy: { id: "asc" }, select: { role: true, isActive: true } }),
    db.user.findMany({ where: { memberships: { some: { hotelId: B.hotel.id } } }, orderBy: { id: "asc" }, select: { name: true, passwordHash: true } }),
    db.auditLog.count({ where: { hotelId: B.hotel.id } }),
  ]);
  return JSON.stringify({ items, order, table, qr, session, req, category, menuItems, memberships, users, audits });
}

describe("hotel A staff cannot touch hotel B records by id", () => {
  const cases: { name: string; who: "admin" | "manager" | "waiter" | "kitchen"; handler: Handler; method: string; id: () => string; body?: () => unknown }[] = [
    // management
    { name: "edit table", who: "admin", handler: patchTable, method: "PATCH", id: () => B.table.id, body: () => ({ label: "Hacked" }) },
    { name: "issue QR", who: "admin", handler: issueQr, method: "POST", id: () => B.table.id },
    { name: "revoke QR", who: "admin", handler: revokeQr, method: "DELETE", id: () => B.table.id },
    { name: "edit category", who: "manager", handler: patchCategory, method: "PATCH", id: () => B.menu.category.id, body: () => ({ name: "Hacked" }) },
    { name: "delete category", who: "manager", handler: deleteCategory, method: "DELETE", id: () => B.menu.category.id },
    {
      name: "replace menu item",
      who: "manager",
      handler: putItem,
      method: "PUT",
      id: () => B.menu.simple.id,
      body: () => ({ categoryId: A.menu.category.id, name: "Hacked", basePrice: "1.00" }),
    },
    { name: "mark item unavailable", who: "manager", handler: patchItem, method: "PATCH", id: () => B.menu.simple.id, body: () => ({ isAvailable: false }) },
    { name: "delete menu item", who: "manager", handler: deleteItem, method: "DELETE", id: () => B.menu.pizza.id },
    { name: "view order detail", who: "manager", handler: adminOrder, method: "GET", id: () => B.order.id },
    { name: "change staff role", who: "admin", handler: patchStaff, method: "PATCH", id: () => B.membershipIds[0], body: () => ({ role: "waiter" }) },
    { name: "deactivate staff", who: "admin", handler: patchStaff, method: "PATCH", id: () => B.membershipIds[1], body: () => ({ isActive: false }) },
    { name: "reset staff password", who: "admin", handler: resetPassword, method: "POST", id: () => B.membershipIds[2], body: () => ({ password: "attacker-password" }) },
    // kitchen
    { name: "accept ticket", who: "kitchen", handler: acceptTicket, method: "POST", id: () => B.order.id },
    { name: "kitchen status", who: "kitchen", handler: kitchenStatus, method: "PATCH", id: () => B.order.items[0].id, body: () => ({ status: "accepted", expectedVersion: 0 }) },
    { name: "kitchen reject", who: "kitchen", handler: kitchenStatus, method: "PATCH", id: () => B.order.items[0].id, body: () => ({ status: "rejected", expectedVersion: 0, reason: "nope" }) },
    { name: "kitchen note", who: "kitchen", handler: kitchenNote, method: "POST", id: () => B.order.items[0].id, body: () => ({ kitchenNote: "hacked", expectedVersion: 0 }) },
    // floor
    { name: "cancel item", who: "waiter", handler: cancelItem, method: "POST", id: () => B.order.items[1].id, body: () => ({ reason: "cross-hotel", expectedVersion: 0 }) },
    { name: "floor status", who: "waiter", handler: floorStatus, method: "PATCH", id: () => B.order.items[0].id, body: () => ({ status: "served", expectedVersion: 0 }) },
    { name: "act on request", who: "waiter", handler: actOnRequest, method: "PATCH", id: () => B.serviceRequest.id, body: () => ({ action: "resolve", expectedVersion: 0 }) },
    { name: "close table session", who: "waiter", handler: closeSession, method: "POST", id: () => B.table.id },
  ];

  it.each(cases)("$who: $name → 404", async ({ who, handler, method, id, body }) => {
    const before = await snapshotB();
    const res = await handler(request(`/x/${id()}`, { method, cookie: A.cookies[who], body: body?.() }), params({ id: id() }));
    expect(res.status).toBe(404);
    expect(await snapshotB()).toBe(before);
  });

  it("an A admin cannot create a menu item in a B category", async () => {
    const res = await createItem(request("/api/admin/items", { cookie: A.cookies.admin, body: { categoryId: B.menu.category.id, name: "Sneaky", basePrice: "1.00" } }), {});
    expect([400, 404]).toContain(res.status);
    expect(await db.menuItem.count({ where: { name: "Sneaky" } })).toBe(0);
  });

  it("a cookie naming hotel B for an A-only user is refused", async () => {
    const forged = staffCookie({ userId: A.staff.admin.userId, hotelId: B.hotel.id });
    expect((await adminOrders(request("/api/admin/orders", { cookie: forged }), {})).status).toBe(401);
  });
});

describe("hotel A list endpoints never include hotel B data", () => {
  const bIds = () => [B.hotel.id, B.table.id, B.order.id, B.serviceRequest.id, B.menu.simple.id, B.menu.pizza.id, B.menu.category.id, ...B.order.items.map((i: { id: string }) => i.id), ...B.membershipIds, ...Object.values(B.staff).map((s) => s.userId)];

  const lists: { name: string; who: "admin" | "waiter" | "kitchen"; call: (cookie: string) => Promise<Response> }[] = [
    { name: "admin tables", who: "admin", call: (c) => adminTables(request("/api/admin/tables", { cookie: c }), {}) },
    { name: "admin menu", who: "admin", call: (c) => adminMenu(request("/api/admin/menu", { cookie: c }), {}) },
    { name: "admin orders", who: "admin", call: (c) => adminOrders(request("/api/admin/orders", { cookie: c }), {}) },
    { name: "admin staff", who: "admin", call: (c) => adminStaff(request("/api/admin/staff", { cookie: c }), {}) },
    { name: "kitchen queue", who: "kitchen", call: (c) => kitchenQueue(request("/api/kitchen/orders", { cookie: c }), {}) },
    { name: "floor snapshot", who: "waiter", call: (c) => floor(request("/api/staff/floor", { cookie: c }), {}) },
    { name: "service requests", who: "waiter", call: (c) => staffRequests(request("/api/staff/service-requests", { cookie: c }), {}) },
  ];

  it.each(lists)("$name", async ({ who, call }) => {
    const res = await call(A.cookies[who]);
    expect(res.status).toBe(200);
    const body = await res.text();
    for (const id of bIds()) expect(body).not.toContain(id);
    expect(body).not.toContain("B-ONLY-TABLE");
    expect(body).not.toContain("Bravo Hotel");
  });
});

describe("guests are confined to their own table session", () => {
  it("cannot read another hotel's order", async () => {
    const res = await guestOrderGet(request(`/api/guest/orders/${B.order.id}`, { cookie: A.guest }), params({ id: B.order.id }));
    expect(res.status).toBe(404);
  });

  it("order history lists only their own session's orders", async () => {
    const body = await (await guestOrders(request("/api/guest/orders", { cookie: A.guest }), {})).text();
    expect(body).toContain(A.order.id);
    expect(body).not.toContain(B.order.id);
  });

  it("cannot order another hotel's menu items", async () => {
    const before = await db.order.count();
    const res = await placeOrder(
      request("/api/guest/orders", { cookie: A.guest, body: { idempotencyKey: "tenant-cross-menu", lines: [{ menuItemId: B.menu.simple.id, quantity: 1 }] } }),
      {},
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("CART_INVALID");
    expect(await db.order.count()).toBe(before);
  });

  it("cannot raise a cancel request against another hotel's item", async () => {
    const before = await db.serviceRequest.count();
    const res = await guestRequest(request("/api/guest/service-requests", { cookie: A.guest, body: { type: "cancel_item", orderItemId: B.order.items[0].id } }), {});
    expect([400, 404]).toContain(res.status);
    expect(await db.serviceRequest.count()).toBe(before);
  });
});
