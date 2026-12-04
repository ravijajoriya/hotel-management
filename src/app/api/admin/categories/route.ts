import { requireStaff } from "@/server/auth/staff";
import { json, parseBody, route } from "@/server/http";
import { categoryInput, createCategory, getAdminMenu } from "@/server/menu";

export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ categories: (await getAdminMenu(staff.hotelId)).categories });
});

export const POST = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ category: await createCategory(staff, await parseBody(req, categoryInput)) }, { status: 201 });
});
