import { requireStaff } from "@/server/auth/staff";
import { json, parseBody, route } from "@/server/http";
import { createMenuItem, getAdminMenu, menuItemInput } from "@/server/menu";

export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ items: (await getAdminMenu(staff.hotelId)).items });
});

export const POST = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ item: await createMenuItem(staff, await parseBody(req, menuItemInput)) }, { status: 201 });
});
