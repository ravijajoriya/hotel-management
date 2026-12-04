import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { updateStaff, updateStaffInput } from "@/server/staff-admin";

type Ctx = { params: Promise<{ id: string }> };

/** Change name, role or active status of a staff membership. */
export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json(await updateStaff(staff, id, await parseBody(req, updateStaffInput)));
});
