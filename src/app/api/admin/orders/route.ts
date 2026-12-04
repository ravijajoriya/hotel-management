import { requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";
import { listOrders, ordersQuery } from "@/server/admin-orders";

/** Orders for one day in the hotel's time zone (?day=YYYY-MM-DD&status=active|served|...), with a summary. */
export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  const query = ordersQuery.parse(Object.fromEntries(req.nextUrl.searchParams));
  return json(await listOrders(staff, query));
});
