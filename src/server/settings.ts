import { z } from "zod";
import { db } from "./db";
import { audit } from "./audit";
import type { StaffContext } from "./auth/staff";

const rate = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d(\.\d{1,4})?$/.test(v) && Number(v) <= 1, "Enter a rate between 0 and 1, e.g. 0.05 for 5%");

export const settingsInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z
    .string()
    .trim()
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Unknown time zone")
    .optional(),
  currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code").optional(),
  taxRate: rate.optional(),
  serviceFeeRate: rate.optional(),
  pricesIncludeTax: z.boolean().optional(),
});

function serialize(h: Awaited<ReturnType<typeof db.hotel.findUniqueOrThrow>>) {
  return {
    name: h.name,
    timezone: h.timezone,
    currencyCode: h.currencyCode,
    taxRate: h.taxRate.toFixed(4),
    serviceFeeRate: h.serviceFeeRate.toFixed(4),
    pricesIncludeTax: h.pricesIncludeTax,
  };
}

export async function getSettings(hotelId: string) {
  return serialize(await db.hotel.findUniqueOrThrow({ where: { id: hotelId } }));
}

/**
 * Update hotel settings. Changing the currency also updates menu items, since an order
 * must be in a single currency. Existing orders keep their own currency and tax snapshot.
 */
export async function updateSettings(staff: StaffContext, input: z.infer<typeof settingsInput>) {
  const hotel = await db.$transaction(async (tx) => {
    const before = await tx.hotel.findUniqueOrThrow({ where: { id: staff.hotelId } });
    const updated = await tx.hotel.update({ where: { id: staff.hotelId }, data: input });
    if (input.currencyCode && input.currencyCode !== before.currencyCode) {
      await tx.menuItem.updateMany({ where: { hotelId: staff.hotelId }, data: { currencyCode: input.currencyCode } });
    }
    await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "settings.update", entityType: "hotel", entityId: staff.hotelId, details: { before: serialize(before), after: serialize(updated) } }, tx);
    return updated;
  });
  return serialize(hotel);
}
