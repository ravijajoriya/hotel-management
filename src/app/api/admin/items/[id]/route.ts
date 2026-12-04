import { z } from "zod";
import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { menuItemInput, setMenuItemFlags, updateMenuItem } from "@/server/menu";

type Ctx = { params: Promise<{ id: string }> };

/** Full replace of the item and its options. */
export const PUT = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json({ item: await updateMenuItem(staff, id, await parseBody(req, menuItemInput)) });
});

const flags = z.object({ isAvailable: z.boolean().optional(), isActive: z.boolean().optional() });

/** Quick toggles: sold out / available, hide / show. */
export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json({ item: await setMenuItemFlags(staff, id, await parseBody(req, flags)) });
});

/** Soft delete: the item disappears from the guest menu but past orders keep their snapshot. */
export const DELETE = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json({ item: await setMenuItemFlags(staff, id, { isActive: false }) });
});
