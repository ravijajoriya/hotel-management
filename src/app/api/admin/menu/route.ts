import { requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";
import { getAdminMenu } from "@/server/menu";

/** Full menu for editing, including inactive categories/items. */
export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json(await getAdminMenu(staff.hotelId));
});
