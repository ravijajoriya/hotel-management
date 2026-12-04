import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { resetPasswordInput, resetStaffPassword } from "@/server/staff-admin";

type Ctx = { params: Promise<{ id: string }> };

/** Set a new password for a staff member. */
export const POST = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json(await resetStaffPassword(staff, id, await parseBody(req, resetPasswordInput)));
});
