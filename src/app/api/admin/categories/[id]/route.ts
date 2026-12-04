import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { categoryInput, updateCategory } from "@/server/menu";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json({ category: await updateCategory(staff, id, await parseBody(req, categoryInput.partial())) });
});

/** Soft delete: hide the category (and its items) from guests; history is kept. */
export const DELETE = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json({ category: await updateCategory(staff, id, { isActive: false }) });
});
