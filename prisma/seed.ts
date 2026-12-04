/**
 * Demo data: one hotel, a staff account per role, six tables with QR tokens, and a menu.
 * Run with `npx prisma db seed` (or `npm run db:seed`). Safe to re-run: it wipes demo data first.
 * Demo QR links are printed and written to .demo-qr-links.txt (git-ignored).
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { hashPassword, randomToken, sha256 } from "../src/server/crypto";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const DEMO_PASSWORD = "password123";

async function main() {
  const existing = await db.hotel.findFirst({ where: { name: "Demo Grand Hotel" } });
  if (existing) {
    // Orders reference tables/menu without cascade; clear dependents first.
    await db.serviceRequest.deleteMany({ where: { hotelId: existing.id } });
    await db.order.deleteMany({ where: { hotelId: existing.id } });
    await db.tableSession.deleteMany({ where: { hotelId: existing.id } });
    await db.menuItem.deleteMany({ where: { hotelId: existing.id } });
    await db.auditLog.deleteMany({ where: { hotelId: existing.id } });
    await db.hotel.delete({ where: { id: existing.id } });
  }
  await db.user.deleteMany({ where: { email: { endsWith: "@demo.hotel" } } });

  const hotel = await db.hotel.create({
    data: {
      name: "Demo Grand Hotel",
      timezone: "Asia/Kolkata",
      currencyCode: "INR",
      taxRate: "0.0500",
      serviceFeeRate: "0",
      pricesIncludeTax: false,
    },
  });

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const staff = [
    { name: "Asha Admin", email: "admin@demo.hotel", role: "admin" },
    { name: "Manoj Manager", email: "manager@demo.hotel", role: "manager" },
    { name: "Wendy Waiter", email: "waiter@demo.hotel", role: "waiter" },
    { name: "Kiran Kitchen", email: "kitchen@demo.hotel", role: "kitchen" },
  ] as const;
  for (const s of staff) {
    await db.user.create({
      data: {
        name: s.name,
        email: s.email,
        passwordHash,
        memberships: { create: { hotelId: hotel.id, role: s.role } },
      },
    });
  }

  const links: string[] = [];
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const tableDefs = [
    { label: "T1", area: "Main hall", capacity: 2 },
    { label: "T2", area: "Main hall", capacity: 4 },
    { label: "T3", area: "Main hall", capacity: 4 },
    { label: "T4", area: "Main hall", capacity: 6 },
    { label: "P1", area: "Poolside", capacity: 4 },
    { label: "P2", area: "Poolside", capacity: 4 },
  ];
  for (const t of tableDefs) {
    const table = await db.diningTable.create({ data: { hotelId: hotel.id, ...t } });
    const raw = randomToken(32);
    await db.qrToken.create({ data: { tableId: table.id, tokenHash: sha256(raw) } });
    links.push(`${t.label.padEnd(4)} ${base}/t/${raw}`);
  }

  const cat = async (name: string, sortOrder: number) =>
    db.menuCategory.create({ data: { hotelId: hotel.id, name, sortOrder } });
  const starters = await cat("Starters", 1);
  const mains = await cat("Mains", 2);
  const desserts = await cat("Desserts", 3);
  const drinks = await cat("Drinks", 4);

  const SPICE = ["Mild", "Medium", "Hot", "Extra hot"];
  const SWEET = ["Less sweet", "Regular", "Extra sweet"];

  type OptionDef = {
    name: string;
    optionType: "single" | "multi";
    required: boolean;
    minSelect: number;
    maxSelect: number;
    values: { label: string; priceDelta: string }[];
  };
  const item = async (d: {
    categoryId: string;
    name: string;
    description: string;
    price: string;
    allergens?: string[];
    spice?: boolean;
    sweet?: boolean;
    available?: boolean;
    imageUrl?: string;
    options?: OptionDef[];
    sortOrder: number;
  }) =>
    db.menuItem.create({
      data: {
        hotelId: hotel.id,
        categoryId: d.categoryId,
        name: d.name,
        description: d.description,
        basePrice: d.price,
        currencyCode: "INR",
        allergens: d.allergens ?? [],
        spiceLevels: d.spice ? SPICE : [],
        sweetnessLevels: d.sweet ? SWEET : [],
        isAvailable: d.available ?? true,
        imageUrl: d.imageUrl,
        sortOrder: d.sortOrder,
        options: {
          create: (d.options ?? []).map((o, i) => ({
            name: o.name,
            optionType: o.optionType,
            required: o.required,
            minSelect: o.minSelect,
            maxSelect: o.maxSelect,
            sortOrder: i,
            values: { create: o.values.map((v, j) => ({ label: v.label, priceDelta: v.priceDelta, sortOrder: j })) },
          })),
        },
      },
    });

  await item({ categoryId: starters.id, sortOrder: 1, name: "Paneer Tikka", description: "Chargrilled cottage cheese with peppers and onion, mint chutney.", price: "320.00", allergens: ["dairy"], spice: true });
  await item({ categoryId: starters.id, sortOrder: 2, name: "Crispy Corn", description: "Golden fried sweet corn tossed with spring onion and pepper.", price: "240.00", spice: true });
  await item({ categoryId: starters.id, sortOrder: 3, name: "Tomato Basil Soup", description: "Slow-roasted tomatoes, fresh basil, served with garlic bread.", price: "190.00", allergens: ["gluten", "dairy"],
    options: [{ name: "Add-ons", optionType: "multi", required: false, minSelect: 0, maxSelect: 2, values: [{ label: "Extra garlic bread", priceDelta: "60.00" }, { label: "Cream swirl", priceDelta: "30.00" }] }] });
  await item({ categoryId: mains.id, sortOrder: 1, name: "Butter Chicken", description: "Tandoori chicken simmered in a rich tomato and butter gravy.", price: "450.00", allergens: ["dairy", "nuts"], spice: true,
    options: [
      { name: "Portion", optionType: "single", required: true, minSelect: 1, maxSelect: 1, values: [{ label: "Half", priceDelta: "0.00" }, { label: "Full", priceDelta: "180.00" }] },
      { name: "Bread", optionType: "multi", required: false, minSelect: 0, maxSelect: 3, values: [{ label: "Butter naan", priceDelta: "70.00" }, { label: "Garlic naan", priceDelta: "80.00" }, { label: "Tandoori roti", priceDelta: "40.00" }] },
    ] });
  await item({ categoryId: mains.id, sortOrder: 2, name: "Veg Biryani", description: "Fragrant basmati rice layered with vegetables and whole spices, raita on the side.", price: "380.00", allergens: ["dairy"], spice: true });
  await item({ categoryId: mains.id, sortOrder: 3, name: "Grilled Fish", description: "Catch of the day with lemon butter, herbed potatoes and greens.", price: "620.00", allergens: ["fish", "dairy"], available: false });
  await item({ categoryId: mains.id, sortOrder: 4, name: "Margherita Pizza", description: "Wood-fired, San Marzano tomato, fresh mozzarella, basil.", price: "420.00", allergens: ["gluten", "dairy"],
    options: [
      { name: "Size", optionType: "single", required: true, minSelect: 1, maxSelect: 1, values: [{ label: "Regular 9\"", priceDelta: "0.00" }, { label: "Large 12\"", priceDelta: "160.00" }] },
      { name: "Extra toppings", optionType: "multi", required: false, minSelect: 0, maxSelect: 4, values: [{ label: "Olives", priceDelta: "50.00" }, { label: "Jalapeños", priceDelta: "50.00" }, { label: "Mushrooms", priceDelta: "60.00" }, { label: "Extra cheese", priceDelta: "80.00" }] },
    ] });
  await item({ categoryId: desserts.id, sortOrder: 1, name: "Gulab Jamun", description: "Warm milk dumplings in rose-cardamom syrup.", price: "160.00", allergens: ["dairy", "gluten"], sweet: true });
  await item({ categoryId: desserts.id, sortOrder: 2, name: "Chocolate Brownie", description: "Fudgy brownie with vanilla ice cream.", price: "240.00", allergens: ["dairy", "gluten", "eggs", "nuts"], sweet: true });
  await item({ categoryId: drinks.id, sortOrder: 1, name: "Masala Chai", description: "Spiced Indian tea brewed with milk.", price: "90.00", allergens: ["dairy"], sweet: true });
  await item({ categoryId: drinks.id, sortOrder: 2, name: "Fresh Lime Soda", description: "Sweet, salted or mixed.", price: "120.00",
    options: [{ name: "Style", optionType: "single", required: true, minSelect: 1, maxSelect: 1, values: [{ label: "Sweet", priceDelta: "0.00" }, { label: "Salted", priceDelta: "0.00" }, { label: "Mixed", priceDelta: "0.00" }] }] });
  await item({ categoryId: drinks.id, sortOrder: 3, name: "Mineral Water", description: "1 litre bottle.", price: "60.00" });

  writeFileSync(".demo-qr-links.txt", links.join("\n") + "\n");
  console.log(`\nSeeded "${hotel.name}".`);
  console.log(`Staff logins (password: ${DEMO_PASSWORD}): ${staff.map((s) => `${s.email} (${s.role})`).join(", ")}`);
  console.log("Guest QR links (also saved to .demo-qr-links.txt):\n" + links.join("\n"));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
