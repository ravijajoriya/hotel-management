import { z } from "zod";
import { db, Prisma } from "./db";
import { audit } from "./audit";
import { badRequest, notFound } from "./errors";
import type { StaffContext } from "./auth/staff";

// ───────────────────────── Guest menu ─────────────────────────

/**
 * The published menu for a hotel. Inactive (soft-deleted) items and categories are hidden;
 * temporarily unavailable items/choices are returned with `isAvailable: false` so the guest
 * menu can mark them clearly. Prices are decimal strings sourced from the database.
 */
export async function getGuestMenu(hotelId: string) {
  const categories = await db.menuCategory.findMany({
    where: { hotelId, isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: {
      items: {
        where: { isActive: true },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        include: {
          options: {
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            include: { values: { orderBy: [{ sortOrder: "asc" }, { label: "asc" }] } },
          },
        },
      },
    },
  });
  return categories
    .filter((c) => c.items.length > 0)
    .map((c) => ({
      id: c.id,
      name: c.name,
      items: c.items.map((i) => ({
        id: i.id,
        name: i.name,
        description: i.description,
        imageUrl: i.imageUrl,
        price: i.basePrice.toFixed(2),
        currencyCode: i.currencyCode,
        isAvailable: i.isAvailable,
        allergens: i.allergens,
        spiceLevels: i.spiceLevels,
        sweetnessLevels: i.sweetnessLevels,
        options: i.options.map((o) => ({
          id: o.id,
          name: o.name,
          type: o.optionType,
          required: o.required,
          minSelect: o.minSelect,
          maxSelect: o.maxSelect,
          values: o.values.map((v) => ({
            id: v.id,
            label: v.label,
            priceDelta: v.priceDelta.toFixed(2),
            isAvailable: v.isAvailable,
          })),
        })),
      })),
    }));
}

// ───────────────────── Selection validation ─────────────────────

export type MenuItemWithOptions = Prisma.MenuItemGetPayload<{
  include: { category: true; options: { include: { values: true } } };
}>;

export type LineSelection = {
  optionValueIds: string[];
  spiceLevel?: string | null;
  sweetnessLevel?: string | null;
};

export type SelectedOptionSnapshot = { option: string; value: string; priceDelta: string };

export type LineProblem = { code: string; message: string };

/**
 * Validate a guest's choices for one menu item and price it. Returns problems instead of
 * throwing so a cart review can show every issue at once.
 */
export function priceSelection(item: MenuItemWithOptions, sel: LineSelection) {
  const problems: LineProblem[] = [];
  if (!item.isActive || !item.category.isActive) {
    problems.push({ code: "ITEM_REMOVED", message: `${item.name} is no longer on the menu` });
  } else if (!item.isAvailable) {
    problems.push({ code: "ITEM_UNAVAILABLE", message: `${item.name} is currently unavailable` });
  }

  const ids = new Set(sel.optionValueIds);
  if (ids.size !== sel.optionValueIds.length) {
    problems.push({ code: "DUPLICATE_CHOICE", message: `A choice was selected twice for ${item.name}` });
  }

  let unitPrice = new Prisma.Decimal(item.basePrice);
  const snapshot: SelectedOptionSnapshot[] = [];
  const known = new Set<string>();

  const options = [...item.options].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const option of options) {
    const values = [...option.values].sort((a, b) => a.sortOrder - b.sortOrder);
    const chosen = values.filter((v) => ids.has(v.id));
    values.forEach((v) => known.add(v.id));
    const max = option.optionType === "single" ? 1 : option.maxSelect;
    const min = option.required ? Math.max(1, option.minSelect) : option.minSelect;
    if (chosen.length < min) {
      problems.push({
        code: "CHOICE_REQUIRED",
        message: min === 1 ? `Choose a ${option.name.toLowerCase()} for ${item.name}` : `Choose at least ${min} ${option.name.toLowerCase()} for ${item.name}`,
      });
    }
    if (chosen.length > max) {
      problems.push({ code: "TOO_MANY_CHOICES", message: `Choose at most ${max} ${option.name.toLowerCase()} for ${item.name}` });
    }
    for (const v of chosen) {
      if (!v.isAvailable) {
        problems.push({ code: "CHOICE_UNAVAILABLE", message: `${v.label} is currently unavailable for ${item.name}` });
      }
      unitPrice = unitPrice.plus(v.priceDelta);
      snapshot.push({ option: option.name, value: v.label, priceDelta: v.priceDelta.toFixed(2) });
    }
  }
  if ([...ids].some((id) => !known.has(id))) {
    problems.push({ code: "CHOICE_CHANGED", message: `The choices for ${item.name} have changed. Please re-add it.` });
  }

  const level = (value: string | null | undefined, allowed: string[], what: string) => {
    if (value == null || value === "") return null;
    if (!allowed.includes(value)) {
      problems.push({
        code: "INVALID_LEVEL",
        message: allowed.length ? `"${value}" is not a ${what} option for ${item.name}` : `${item.name} has no ${what} choice`,
      });
      return null;
    }
    return value;
  };
  const spiceLevel = level(sel.spiceLevel, item.spiceLevels, "spice");
  const sweetnessLevel = level(sel.sweetnessLevel, item.sweetnessLevels, "sweetness");

  if (unitPrice.isNegative()) unitPrice = new Prisma.Decimal(0);
  return { unitPrice, snapshot, spiceLevel, sweetnessLevel, problems };
}

// ───────────────────────── Admin ─────────────────────────

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^-?\d{1,10}(\.\d{1,2})?$/.test(v), "Enter an amount with up to 2 decimal places");
const nonNegativeMoney = money.refine((v) => !v.startsWith("-"), "Price cannot be negative");
const levelList = z.array(z.string().trim().min(1).max(30)).max(10);

export const categoryInput = z.object({
  name: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
});

const optionValueInput = z.object({
  id: z.string().uuid().optional(),
  label: z.string().trim().min(1).max(80),
  priceDelta: money.default("0"),
  isAvailable: z.boolean().default(true),
});

const optionInput = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(80),
    optionType: z.enum(["single", "multi"]),
    required: z.boolean().default(false),
    minSelect: z.number().int().min(0).max(20).default(0),
    maxSelect: z.number().int().min(1).max(20).default(1),
    values: z.array(optionValueInput).min(1, "Each option needs at least one choice").max(30),
  })
  .superRefine((o, ctx) => {
    const max = o.optionType === "single" ? 1 : o.maxSelect;
    const min = o.required ? Math.max(1, o.minSelect) : o.minSelect;
    if (min > max) ctx.addIssue({ code: "custom", message: `${o.name}: minimum choices cannot exceed maximum` });
    if (min > o.values.length) ctx.addIssue({ code: "custom", message: `${o.name}: not enough choices for the minimum` });
  });

export const menuItemInput = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(600).optional().nullable(),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .regex(/^https?:\/\/\S+$/i, "Image URL must start with https:// or http://")
    .optional()
    .nullable()
    .or(z.literal("")),
  basePrice: nonNegativeMoney,
  isAvailable: z.boolean().default(true),
  isActive: z.boolean().default(true),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  spiceLevels: levelList.default([]),
  sweetnessLevels: levelList.default([]),
  sortOrder: z.number().int().min(0).max(10000).default(0),
  options: z.array(optionInput).max(10).default([]),
});
export type MenuItemInput = z.infer<typeof menuItemInput>;

const adminItemInclude = {
  options: {
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { values: { orderBy: [{ sortOrder: "asc" }, { label: "asc" }] } },
  },
} satisfies Prisma.MenuItemInclude;

function serializeAdminItem(i: Prisma.MenuItemGetPayload<{ include: typeof adminItemInclude }>) {
  return {
    id: i.id,
    categoryId: i.categoryId,
    name: i.name,
    description: i.description,
    imageUrl: i.imageUrl,
    basePrice: i.basePrice.toFixed(2),
    currencyCode: i.currencyCode,
    isAvailable: i.isAvailable,
    isActive: i.isActive,
    allergens: i.allergens,
    spiceLevels: i.spiceLevels,
    sweetnessLevels: i.sweetnessLevels,
    sortOrder: i.sortOrder,
    options: i.options.map((o) => ({
      id: o.id,
      name: o.name,
      optionType: o.optionType,
      required: o.required,
      minSelect: o.minSelect,
      maxSelect: o.maxSelect,
      values: o.values.map((v) => ({ id: v.id, label: v.label, priceDelta: v.priceDelta.toFixed(2), isAvailable: v.isAvailable })),
    })),
  };
}

export async function getAdminMenu(hotelId: string) {
  const [categories, items] = await Promise.all([
    db.menuCategory.findMany({ where: { hotelId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.menuItem.findMany({ where: { hotelId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: adminItemInclude }),
  ]);
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder, isActive: c.isActive })),
    items: items.map(serializeAdminItem),
  };
}

export async function createCategory(staff: StaffContext, input: z.infer<typeof categoryInput>) {
  const max = await db.menuCategory.aggregate({ where: { hotelId: staff.hotelId }, _max: { sortOrder: true } });
  const category = await db.menuCategory.create({
    data: {
      hotelId: staff.hotelId,
      name: input.name,
      sortOrder: input.sortOrder ?? (max._max.sortOrder ?? 0) + 1,
      isActive: input.isActive ?? true,
    },
  });
  await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "category.create", entityType: "menu_category", entityId: category.id });
  return category;
}

export async function updateCategory(staff: StaffContext, id: string, input: Partial<z.infer<typeof categoryInput>>) {
  const category = await db.menuCategory.findFirst({ where: { id, hotelId: staff.hotelId } });
  if (!category) throw notFound("Category");
  const updated = await db.menuCategory.update({ where: { id }, data: input });
  await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "category.update", entityType: "menu_category", entityId: id, details: input });
  return updated;
}

async function assertCategory(hotelId: string, categoryId: string) {
  const category = await db.menuCategory.findFirst({ where: { id: categoryId, hotelId } });
  if (!category) throw badRequest("Choose a valid category");
}

export async function createMenuItem(staff: StaffContext, input: MenuItemInput) {
  await assertCategory(staff.hotelId, input.categoryId);
  const hotel = await db.hotel.findUniqueOrThrow({ where: { id: staff.hotelId } });
  const item = await db.menuItem.create({
    data: {
      hotelId: staff.hotelId,
      categoryId: input.categoryId,
      name: input.name,
      description: input.description || null,
      imageUrl: input.imageUrl || null,
      basePrice: input.basePrice,
      currencyCode: hotel.currencyCode,
      isAvailable: input.isAvailable,
      isActive: input.isActive,
      allergens: input.allergens,
      spiceLevels: input.spiceLevels,
      sweetnessLevels: input.sweetnessLevels,
      sortOrder: input.sortOrder,
      options: {
        create: input.options.map((o, i) => ({
          name: o.name,
          optionType: o.optionType,
          required: o.required,
          minSelect: o.minSelect,
          maxSelect: o.optionType === "single" ? 1 : o.maxSelect,
          sortOrder: i,
          values: { create: o.values.map((v, j) => ({ label: v.label, priceDelta: v.priceDelta, isAvailable: v.isAvailable, sortOrder: j })) },
        })),
      },
    },
    include: adminItemInclude,
  });
  await audit({
    hotelId: staff.hotelId,
    actorUserId: staff.userId,
    action: "menu_item.create",
    entityType: "menu_item",
    entityId: item.id,
    details: { name: item.name, basePrice: input.basePrice },
  });
  return serializeAdminItem(item);
}

/**
 * Replace an item's fields and options. Options/values that keep their id are updated in
 * place (so guests' carts stay valid); missing ones are deleted; new ones are created.
 * Past orders are unaffected because order items store their own snapshots.
 */
export async function updateMenuItem(staff: StaffContext, id: string, input: MenuItemInput) {
  const existing = await db.menuItem.findFirst({ where: { id, hotelId: staff.hotelId }, include: adminItemInclude });
  if (!existing) throw notFound("Menu item");
  await assertCategory(staff.hotelId, input.categoryId);

  const ownOptionIds = new Set(existing.options.map((o) => o.id));
  const ownValueIds = new Set(existing.options.flatMap((o) => o.values.map((v) => v.id)));
  for (const o of input.options) {
    if (o.id && !ownOptionIds.has(o.id)) throw badRequest("Option does not belong to this item");
    for (const v of o.values) if (v.id && !ownValueIds.has(v.id)) throw badRequest("Choice does not belong to this item");
  }

  const updated = await db.$transaction(async (tx) => {
    await tx.menuItem.update({
      where: { id },
      data: {
        categoryId: input.categoryId,
        name: input.name,
        description: input.description || null,
        imageUrl: input.imageUrl || null,
        basePrice: input.basePrice,
        isAvailable: input.isAvailable,
        isActive: input.isActive,
        allergens: input.allergens,
        spiceLevels: input.spiceLevels,
        sweetnessLevels: input.sweetnessLevels,
        sortOrder: input.sortOrder,
      },
    });
    const keepOptionIds = input.options.flatMap((o) => (o.id ? [o.id] : []));
    await tx.menuItemOption.deleteMany({ where: { menuItemId: id, id: { notIn: keepOptionIds } } });
    for (const [i, o] of input.options.entries()) {
      const data = {
        name: o.name,
        optionType: o.optionType,
        required: o.required,
        minSelect: o.minSelect,
        maxSelect: o.optionType === "single" ? 1 : o.maxSelect,
        sortOrder: i,
      };
      const option = o.id
        ? await tx.menuItemOption.update({ where: { id: o.id }, data })
        : await tx.menuItemOption.create({ data: { ...data, menuItemId: id } });
      const keepValueIds = o.values.flatMap((v) => (v.id ? [v.id] : []));
      await tx.menuOptionValue.deleteMany({ where: { optionId: option.id, id: { notIn: keepValueIds } } });
      for (const [j, v] of o.values.entries()) {
        const vData = { label: v.label, priceDelta: v.priceDelta, isAvailable: v.isAvailable, sortOrder: j };
        if (v.id) await tx.menuOptionValue.update({ where: { id: v.id }, data: { ...vData, optionId: option.id } });
        else await tx.menuOptionValue.create({ data: { ...vData, optionId: option.id } });
      }
    }
    const details: Record<string, string | boolean> = { name: input.name };
    if (!existing.basePrice.equals(input.basePrice)) {
      details.priceFrom = existing.basePrice.toFixed(2);
      details.priceTo = new Prisma.Decimal(input.basePrice).toFixed(2);
    }
    if (existing.isAvailable !== input.isAvailable) details.isAvailable = input.isAvailable;
    if (existing.isActive !== input.isActive) details.isActive = input.isActive;
    await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "menu_item.update", entityType: "menu_item", entityId: id, details }, tx);
    return tx.menuItem.findUniqueOrThrow({ where: { id }, include: adminItemInclude });
  });
  return serializeAdminItem(updated);
}

/** Quick toggles used from the menu list (sold out / back in stock, hide / show). */
export async function setMenuItemFlags(staff: StaffContext, id: string, flags: { isAvailable?: boolean; isActive?: boolean }) {
  const item = await db.menuItem.findFirst({ where: { id, hotelId: staff.hotelId } });
  if (!item) throw notFound("Menu item");
  const updated = await db.menuItem.update({ where: { id }, data: flags, include: adminItemInclude });
  await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "menu_item.flags", entityType: "menu_item", entityId: id, details: flags });
  return serializeAdminItem(updated);
}
