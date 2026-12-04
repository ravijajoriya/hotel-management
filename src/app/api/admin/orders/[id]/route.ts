import { requireStaff } from "@/server/auth/staff";
import { getOrderDetail } from "@/server/admin-orders";
import { idParam, json, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Full order history: items, snapshots, and every status change with who made it. */
export const GET = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  return json({ order: await getOrderDetail(staff, await idParam(params)) });
});
