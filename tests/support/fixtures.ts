import { NextRequest } from "next/server";
import { db } from "@/server/db";
import { hashPassword, randomToken, sha256, signPayload } from "@/server/crypto";
import { STAFF_COOKIE, type StaffContext } from "@/server/auth/staff";
import { GUEST_COOKIE } from "@/server/guest";
import { resetRateLimits } from "@/server/rate-limit";
import type { StaffRole } from "@/generated/prisma/client";

/** Wipe every table between tests. */
export async function resetDb() {
  resetRateLimits();
  const rows = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length) {
    await db.$executeRawUnsafe(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} CASCADE`);
  }
}

let passwordHashCache: string | null = null;

export async function makeHotel(name = "Test Hotel", overrides: Partial<{ taxRate: string; serviceFeeRate: string; pricesIncludeTax: boolean }> = {}) {
  return db.hotel.create({
    data: { name, currencyCode: "INR", timezone: "Asia/Kolkata", taxRate: "0.0500", serviceFeeRate: "0", ...overrides },
  });
}

export async function makeStaff(hotelId: string, role: StaffRole, email?: string): Promise<StaffContext> {
  passwordHashCache ??= await hashPassword("password123");
  const hotel = await db.hotel.findUniqueOrThrow({ where: { id: hotelId } });
  const user = await db.user.create({
    data: {
      name: `${role} user`,
      email: email ?? `${role}-${randomToken(4)}@test.hotel`.toLowerCase(),
      passwordHash: passwordHashCache,
      memberships: { create: { hotelId, role } },
    },
  });
  return { userId: user.id, name: user.name, email: user.email, hotelId, hotelName: hotel.name, timezone: hotel.timezone, currencyCode: hotel.currencyCode, role };
}

export async function makeTable(hotelId: string, label = "T1") {
  const table = await db.diningTable.create({ data: { hotelId, label } });
  const raw = randomToken(32);
  const qr = await db.qrToken.create({ data: { tableId: table.id, tokenHash: sha256(raw) } });
  return { table, rawToken: raw, qr };
}

/** A small menu: one simple item, one item with required + multi options and a spice scale. */
export async function makeMenu(hotelId: string) {
  const category = await db.menuCategory.create({ data: { hotelId, name: "Mains" } });
  const simple = await db.menuItem.create({
    data: { hotelId, categoryId: category.id, name: "Soup", basePrice: "100.00", currencyCode: "INR" },
  });
  const pizza = await db.menuItem.create({
    data: {
      hotelId,
      categoryId: category.id,
      name: "Pizza",
      basePrice: "400.00",
      currencyCode: "INR",
      allergens: ["gluten"],
      spiceLevels: ["Mild", "Hot"],
      options: {
        create: [
          {
            name: "Size",
            optionType: "single",
            required: true,
            minSelect: 1,
            maxSelect: 1,
            values: { create: [{ label: "Regular", priceDelta: "0" }, { label: "Large", priceDelta: "150.00" }] },
          },
          {
            name: "Toppings",
            optionType: "multi",
            required: false,
            minSelect: 0,
            maxSelect: 2,
            values: {
              create: [
                { label: "Olives", priceDelta: "50.00" },
                { label: "Cheese", priceDelta: "80.00" },
                { label: "Corn", priceDelta: "40.00" },
              ],
            },
          },
        ],
      },
    },
    include: { options: { include: { values: true }, orderBy: { name: "asc" } } },
  });
  const size = pizza.options.find((o) => o.name === "Size")!;
  const toppings = pizza.options.find((o) => o.name === "Toppings")!;
  const v = (opt: typeof size, label: string) => opt.values.find((x) => x.label === label)!.id;
  return {
    category,
    simple,
    pizza,
    ids: {
      regular: v(size, "Regular"),
      large: v(size, "Large"),
      olives: v(toppings, "Olives"),
      cheese: v(toppings, "Cheese"),
      corn: v(toppings, "Corn"),
    },
  };
}

export function staffCookie(staff: Pick<StaffContext, "userId" | "hotelId">) {
  return `${STAFF_COOKIE}=${signPayload({ uid: staff.userId, hid: staff.hotelId }, 3600)}`;
}

export function guestCookie(sessionId: string, qrTokenId: string) {
  return `${GUEST_COOKIE}=${signPayload({ sid: sessionId, qid: qrTokenId }, 3600)}`;
}

/** Build a NextRequest to call a route handler directly. */
export function request(
  path: string,
  opts: { method?: string; body?: unknown; cookie?: string; ip?: string; origin?: string } = {},
) {
  const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": opts.ip ?? "10.0.0.1", host: "localhost:3000" });
  if (opts.cookie) headers.set("cookie", opts.cookie);
  if (opts.origin) headers.set("origin", opts.origin);
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export function params<T extends Record<string, string>>(p: T) {
  return { params: Promise.resolve(p) };
}
