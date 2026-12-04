import { requireStaff } from "@/server/auth/staff";
import { json, parseBody, route } from "@/server/http";
import { createStaff, createStaffInput, listStaff } from "@/server/staff-admin";

export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ staff: await listStaff(staff) });
});

export const POST = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json(await createStaff(staff, await parseBody(req, createStaffInput)), { status: 201 });
});
