import { beforeEach, describe, expect, it } from "vitest";
import { GET as guestMenu } from "@/app/api/guest/menu/route";
import { POST as createItem } from "@/app/api/admin/items/route";
import { PUT as putItem, PATCH as patchItem } from "@/app/api/admin/items/[id]/route";
import { db } from "@/server/db";
import { priceSelection, type MenuItemWithOptions } from "@/server/menu";
import { guestCookie, makeHotel, makeMenu, makeStaff, makeTable, params, request, resetDb, staffCookie } from "./support/fixtures";

beforeEach(resetDb);

async function guestSetup() {
  const hotel = await makeHotel();
  const { table, qr } = await makeTable(hotel.id);
  const session = await db.tableSession.create({ data: { hotelId: hotel.id, tableId: table.id, qrTokenId: qr.id } });
  return { hotel, table, cookie: guestCookie(session.id, qr.id) };
}

const loadItem = (id: string) =>
  db.menuItem.findUniqueOrThrow({ where: { id }, include: { category: true, options: { include: { values: true } } } }) as Promise<MenuItemWithOptions>;

describe("guest menu", () => {
  it("requires a valid guest session", async () => {
    expect((await guestMenu(request("/api/guest/menu"), {})).status).toBe(401);
  });

  it("hides inactive items/categories, marks unavailable ones, and only shows the session's hotel", async () => {
    const { hotel, cookie } = await guestSetup();
    const menu = await makeMenu(hotel.id);
    await db.menuItem.update({ where: { id: menu.simple.id }, data: { isAvailable: false } });
    await db.menuItem.create({ data: { hotelId: hotel.id, categoryId: menu.category.id, name: "Retired dish", basePrice: "1", currencyCode: "INR", isActive: false } });
    const hidden = await db.menuCategory.create({ data: { hotelId: hotel.id, name: "Hidden", isActive: false } });
    await db.menuItem.create({ data: { hotelId: hotel.id, categoryId: hidden.id, name: "In hidden category", basePrice: "1", currencyCode: "INR" } });
    const other = await makeHotel("Other");
    await makeMenu(other.id);

    const res = await guestMenu(request("/api/guest/menu", { cookie }), {});
    const body = await res.json();
    const names = body.categories.flatMap((c: { items: { name: string }[] }) => c.items.map((i) => i.name));
    expect(names.sort()).toEqual(["Pizza", "Soup"]);
    const soup = body.categories[0].items.find((i: { name: string }) => i.name === "Soup");
    expect(soup.isAvailable).toBe(false);
    expect(soup.price).toBe("100.00");
  });
});

describe("choice validation and pricing", () => {
  it("prices base + selected option deltas", async () => {
    const hotel = await makeHotel();
    const { pizza, ids } = await makeMenu(hotel.id);
    const r = priceSelection(await loadItem(pizza.id), { optionValueIds: [ids.large, ids.olives, ids.cheese], spiceLevel: "Hot" });
    expect(r.problems).toEqual([]);
    expect(r.unitPrice.toFixed(2)).toBe("680.00"); // 400 + 150 + 50 + 80
    expect(r.spiceLevel).toBe("Hot");
    expect(r.snapshot.map((s) => s.value)).toEqual(["Large", "Olives", "Cheese"]);
  });

  it("rejects missing required choice, too many choices, bad level, and foreign value ids", async () => {
    const hotel = await makeHotel();
    const { pizza, simple, ids } = await makeMenu(hotel.id);
    const item = await loadItem(pizza.id);
    const codes = (sel: Parameters<typeof priceSelection>[1]) => priceSelection(item, sel).problems.map((p) => p.code);
    expect(codes({ optionValueIds: [] })).toContain("CHOICE_REQUIRED");
    expect(codes({ optionValueIds: [ids.regular, ids.large] })).toContain("TOO_MANY_CHOICES");
    expect(codes({ optionValueIds: [ids.regular, ids.olives, ids.cheese, ids.corn] })).toContain("TOO_MANY_CHOICES");
    expect(codes({ optionValueIds: [ids.regular], spiceLevel: "Volcanic" })).toContain("INVALID_LEVEL");
    expect(codes({ optionValueIds: [ids.regular, "00000000-0000-4000-8000-000000000000"] })).toContain("CHOICE_CHANGED");
    // Soup has no sweetness scale at all.
    expect(priceSelection(await loadItem(simple.id), { optionValueIds: [], sweetnessLevel: "Regular" }).problems[0].code).toBe("INVALID_LEVEL");
  });

  it("flags unavailable items and choices", async () => {
    const hotel = await makeHotel();
    const { pizza, ids } = await makeMenu(hotel.id);
    await db.menuOptionValue.update({ where: { id: ids.large }, data: { isAvailable: false } });
    await db.menuItem.update({ where: { id: pizza.id }, data: { isAvailable: false } });
    const codes = priceSelection(await loadItem(pizza.id), { optionValueIds: [ids.large] }).problems.map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["ITEM_UNAVAILABLE", "CHOICE_UNAVAILABLE"]));
  });
});

describe("admin menu editing", () => {
  it("validates option rules on create", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager");
    const { category } = await makeMenu(hotel.id);
    const res = await createItem(
      request("/api/admin/items", {
        cookie: staffCookie(manager),
        body: {
          categoryId: category.id,
          name: "Bad",
          basePrice: "10.999",
          options: [{ name: "Size", optionType: "multi", required: true, minSelect: 3, maxSelect: 2, values: [{ label: "A" }] }],
        },
      }),
      {},
    );
    expect(res.status).toBe(400);
  });

  it("updating options keeps ids of retained choices and audits price changes", async () => {
    const hotel = await makeHotel();
    const manager = await makeStaff(hotel.id, "manager");
    const { pizza, ids } = await makeMenu(hotel.id);
    const size = pizza.options.find((o) => o.name === "Size")!;
    const res = await putItem(
      request(`/api/admin/items/${pizza.id}`, {
        method: "PUT",
        cookie: staffCookie(manager),
        body: {
          categoryId: pizza.categoryId,
          name: "Pizza",
          basePrice: "450.00",
          spiceLevels: ["Mild", "Hot"],
          options: [
            {
              id: size.id,
              name: "Size",
              optionType: "single",
              required: true,
              minSelect: 1,
              maxSelect: 1,
              values: [
                { id: ids.regular, label: "Regular", priceDelta: "0" },
                { label: "Family", priceDelta: "300" },
              ],
            },
          ],
        },
      }),
      params({ id: pizza.id }),
    );
    expect(res.status).toBe(200);
    const { item } = await res.json();
    expect(item.basePrice).toBe("450.00");
    expect(item.options).toHaveLength(1);
    expect(item.options[0].values.map((v: { id: string }) => v.id)).toContain(ids.regular);
    expect(await db.menuOptionValue.findUnique({ where: { id: ids.large } })).toBeNull();
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "menu_item.update" } });
    expect(log.details).toMatchObject({ priceFrom: "400.00", priceTo: "450.00" });
  });

  it("cannot edit another hotel's item, and kitchen staff cannot edit the menu", async () => {
    const a = await makeHotel("A");
    const b = await makeHotel("B");
    const { simple: itemB } = await makeMenu(b.id);
    const managerA = await makeStaff(a.id, "manager");
    const res = await patchItem(
      request(`/api/admin/items/${itemB.id}`, { method: "PATCH", cookie: staffCookie(managerA), body: { isAvailable: false } }),
      params({ id: itemB.id }),
    );
    expect(res.status).toBe(404);

    const kitchenB = await makeStaff(b.id, "kitchen");
    const res2 = await patchItem(
      request(`/api/admin/items/${itemB.id}`, { method: "PATCH", cookie: staffCookie(kitchenB), body: { isAvailable: false } }),
      params({ id: itemB.id }),
    );
    expect(res2.status).toBe(403);
  });
});
