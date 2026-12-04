import { requireStaff } from "@/server/auth/staff";
import { idParam, json, route } from "@/server/http";
import { closeTableSession } from "@/server/tables";

type Ctx = { params: Promise<{ id: string }> };

/** Guests have left: close the table's shared session so the next party starts fresh. */
export const POST = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "floor");
  const id = await idParam(params);
  return json(await closeTableSession(staff, id));
});
