import { beforeEach, describe, expect, it } from "vitest";
import { POST as quoteRoute } from "@/app/api/guest/orders/quote/route";
import { GET as listOrders, POST as placeRoute } from "@/app/api/guest/orders/route";
import { GET as getOrder } from "@/app/api/guest/orders/[id]/route";
import { PUT as putItem } from "@/app/api/admin/items/[id]/route";
import { db, Prisma } from "@/server/db";
import { computeTotals } from "@/server/money";
import { deriveOrderStatus } from "@/server/order-status";
import { guestCookie, makeHotel, makeMenu, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

async function setup(hotelOverrides: Parameters<typeof makeHotel>[1] = {}) {
  const hotel = await makeHotel("Test Hotel", hotelOverrides);
  const { table, qr } = await makeTable(hotel.id);
  const session = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: table.id, qrTokenId: qr.id } });
  const menu = await makeMenu(hotel.id);
  return { hotel, table, qr, session, menu, cookie: guestCookie(session.id, qr.id) };
}

const place = (cookie: string, body: unknown) => placeRoute(request("/api/guest/orders", { cookie, body }), {});
const quote = (cookie: string, body: unknown) => quoteRoute(request("/api/guest/orders/quote", { cookie, body }), {});

describe("money", () => {
  it("adds tax on top when prices exclude tax", () => {
    const t = computeTotals([new Prisma.Decimal("100.00"), new Prisma.Decimal("33.33")], { taxRate: "0.05", serviceFeeRate: "0.10", pricesIncludeTax: false });
    expect(t.subtotal.toFixed(2)).toBe("133.33");
    expect(t.serviceFee.toFixed(2)).toBe("13.33");
    expect(t.tax.toFixed(2)).toBe("7.33"); // (133.33 + 13.33) × 5% = 7.333
    expect(t.total.toFixed(2)).toBe("153.99");
  });

  it("reports included tax without adding it", () => {
    const t = computeTotals([new Prisma.Decimal("105.00")], { taxRate: "0.05", serviceFeeRate: "0", pricesIncludeTax: true });
    expect(t.tax.toFixed(2)).toBe("5.00");
    expect(t.total.toFixed(2)).toBe("105.00");
  });
});

describe("derived order status", () => {
  it("follows item states", () => {
    expect(deriveOrderStatus(["queued", "queued"])).toBe("submitted");
    expect(deriveOrderStatus(["accepted", "queued"])).toBe("accepted");
    expect(deriveOrderStatus(["cooking", "accepted"])).toBe("in_preparation");
    expect(deriveOrderStatus(["ready", "cancelled"])).toBe("ready");
    expect(deriveOrderStatus(["served", "ready"])).toBe("ready");
    expect(deriveOrderStatus(["served", "cancelled"])).toBe("served");
    expect(deriveOrderStatus(["cancelled", "cancelled"])).toBe("cancelled");
  });
});

describe("cart quote", () => {
  it("server calculates totals and ignores any client price", async () => {
    const { cookie, menu } = await setup();
    const res = await quote(cookie, {
      lines: [
        { menuItemId: menu.pizza.id, quantity: 2, optionValueIds: [menu.ids.large, menu.ids.olives], spiceLevel: "Hot", price: "1.00" },
        { menuItemId: menu.simple.id, quantity: 1, unitPrice: "0.01" },
      ],
    });
    const q = await res.json();
    expect(res.status).toBe(200);
    expect(q.valid).toBe(true);
    expect(q.lines[0].unitPrice).toBe("600.00"); // 400 + 150 + 50
    expect(q.lines[0].lineTotal).toBe("1200.00");
    expect(q.subtotal).toBe("1300.00");
    expect(q.tax).toBe("65.00");
    expect(q.total).toBe("1365.00");
  });

  it("lists problems for unavailable items instead of failing", async () => {
    const { cookie, menu } = await setup();
    await db.menuItem.update({ where: { id: menu.simple.id }, data: { isAvailable: false } });
    const q = await (await quote(cookie, { lines: [{ menuItemId: menu.simple.id, quantity: 1 }] })).json();
    expect(q.valid).toBe(false);
    expect(q.lines[0].problems[0].code).toBe("ITEM_UNAVAILABLE");
  });

  it("enforces quantity and note limits", async () => {
    const { cookie, menu } = await setup();
    expect((await quote(cookie, { lines: [{ menuItemId: menu.simple.id, quantity: 21 }] })).status).toBe(400);
    expect((await quote(cookie, { lines: [{ menuItemId: menu.simple.id, quantity: 0 }] })).status).toBe(400);
    expect((await quote(cookie, { lines: [{ menuItemId: menu.simple.id, quantity: 1, note: "x".repeat(201) }] })).status).toBe(400);
    expect((await quote(cookie, { lines: [] })).status).toBe(400);
  });

  it("an item from another hotel cannot be ordered", async () => {
    const { cookie } = await setup();
    const other = await makeHotel("Other");
    const otherMenu = await makeMenu(other.id);
    const q = await (await quote(cookie, { lines: [{ menuItemId: otherMenu.simple.id, quantity: 1 }] })).json();
    expect(q.valid).toBe(false);
    expect(q.lines[0].problems[0].code).toBe("ITEM_REMOVED");
  });
});

describe("placing an order", () => {
  it("creates order + item snapshots + events atomically with a human-readable number", async () => {
    const { cookie, menu, hotel } = await setup();
    const res = await place(cookie, {
      idempotencyKey: "key-00000001",
      guestNote: "Birthday table",
      lines: [{ menuItemId: menu.pizza.id, quantity: 1, optionValueIds: [menu.ids.regular, menu.ids.cheese], spiceLevel: "Mild", note: "No onions" }],
    });
    expect(res.status).toBe(201);
    const { order } = await res.json();
    expect(order.orderNumber).toBe(1);
    expect(order.status).toBe("submitted");
    expect(order.total).toBe("504.00"); // (400 + 80) × 1.05
    expect(order.items[0]).toMatchObject({ name: "Pizza", unitPrice: "480.00", spiceLevel: "Mild", note: "No onions", status: "queued" });
    expect(order.items[0].selectedOptions).toEqual([
      { option: "Size", value: "Regular", priceDelta: "0.00" },
      { option: "Toppings", value: "Cheese", priceDelta: "80.00" },
    ]);
    expect(await db.orderStatusEvent.count()).toBe(1);
    expect(await db.orderItemStatusEvent.count()).toBe(1);
    expect((await db.hotel.findUniqueOrThrow({ where: { id: hotel.id } })).orderCounter).toBe(1);

    const second = await (await place(cookie, { idempotencyKey: "key-00000002", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] })).json();
    expect(second.order.orderNumber).toBe(2);
  });

  it("duplicate submit (same idempotency key) creates one order", async () => {
    const { cookie, menu } = await setup();
    const body = { idempotencyKey: "same-key-123", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] };
    const results = await Promise.all([place(cookie, body), place(cookie, body), place(cookie, body)]);
    const ids = new Set(await Promise.all(results.map(async (r) => (await r.json()).order.id)));
    expect(ids.size).toBe(1);
    expect(await db.order.count()).toBe(1);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it("rejects the whole submission (no partial order) when an item became unavailable", async () => {
    const { cookie, menu } = await setup();
    await db.menuItem.update({ where: { id: menu.simple.id }, data: { isAvailable: false } });
    const res = await place(cookie, {
      idempotencyKey: "key-unavail",
      lines: [
        { menuItemId: menu.pizza.id, quantity: 1, optionValueIds: [menu.ids.regular] },
        { menuItemId: menu.simple.id, quantity: 1 },
      ],
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("CART_INVALID");
    expect(body.error.details.lines[1].problems[0].code).toBe("ITEM_UNAVAILABLE");
    expect(await db.order.count()).toBe(0);
  });

  it("refuses to submit when the total changed since review", async () => {
    const { cookie, menu } = await setup();
    const res = await place(cookie, { idempotencyKey: "key-price", expectedTotal: "100.00", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("PRICE_CHANGED");
    expect(body.error.details.total).toBe("105.00");
    expect(await db.order.count()).toBe(0);
  });

  it("snapshots survive menu edits", async () => {
    const { cookie, menu, hotel } = await setup();
    const { order } = await (await place(cookie, { idempotencyKey: "key-snap", lines: [{ menuItemId: menu.pizza.id, quantity: 1, optionValueIds: [menu.ids.large] }] })).json();
    const manager = await makeStaff(hotel.id, "manager");
    await putItem(
      request(`/api/admin/items/${menu.pizza.id}`, {
        method: "PUT",
        cookie: staffCookie(manager),
        body: { categoryId: menu.category.id, name: "Pizza Deluxe", basePrice: "999.00", options: [] },
      }),
      params({ id: menu.pizza.id }),
    );
    const after = await (await getOrder(request(`/api/guest/orders/${order.id}`, { cookie }), params({ id: order.id }))).json();
    expect(after.order.items[0]).toMatchObject({ name: "Pizza", unitPrice: "550.00", selectedOptions: [{ option: "Size", value: "Large", priceDelta: "150.00" }] });
    expect(after.order.total).toBe(order.total);
  });

  it("closed session or revoked QR cannot place orders", async () => {
    const { cookie, menu, session } = await setup();
    await db.tableSession.update({ where: { id: session.id }, data: { closedAt: new Date() } });
    const res = await place(cookie, { idempotencyKey: "key-closed", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] });
    expect(res.status).toBe(401);
  });
});

describe("order history scoping", () => {
  it("guests at the same table see the session's orders; other tables see none", async () => {
    const { cookie, menu, hotel, session, qr } = await setup();
    await place(cookie, { idempotencyKey: "key-history", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] });
    // A second guest at the same table shares the session.
    const sameTable = guestCookie(session.id, qr.id);
    expect((await (await listOrders(request("/api/guest/orders", { cookie: sameTable }), {})).json()).orders).toHaveLength(1);

    const { table: t2, qr: qr2 } = await makeTable(hotel.id, "T2");
    const s2 = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: t2.id, qrTokenId: qr2.id } });
    const otherCookie = guestCookie(s2.id, qr2.id);
    expect((await (await listOrders(request("/api/guest/orders", { cookie: otherCookie }), {})).json()).orders).toHaveLength(0);

    const order = await db.order.findFirstOrThrow();
    const res = await getOrder(request(`/api/guest/orders/${order.id}`, { cookie: otherCookie }), params({ id: order.id }));
    expect(res.status).toBe(404);
    expect((await getOrder(request("/api/guest/orders/not-a-uuid", { cookie }), params({ id: "not-a-uuid" }))).status).toBe(404);
  });

  it("guest view never exposes staff identities", async () => {
    const { cookie, menu, hotel } = await setup();
    const { order } = await (await place(cookie, { idempotencyKey: "key-privacy", lines: [{ menuItemId: menu.simple.id, quantity: 1 }] })).json();
    const staff = await makeStaff(hotel.id, "waiter");
    await db.orderItem.updateMany({ where: { orderId: order.id }, data: { status: "cancelled", cancelledById: staff.userId, cancellationReason: "Guest changed mind", kitchenNote: "internal" } });
    const text = await (await getOrder(request(`/api/guest/orders/${order.id}`, { cookie }), params({ id: order.id }))).text();
    expect(text).not.toContain(staff.userId);
    expect(text).not.toContain("internal");
    expect(text).toContain("Guest changed mind");
  });
});
