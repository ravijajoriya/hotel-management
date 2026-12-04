import { requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";
import { getFloorSnapshot } from "@/server/service-requests";

/** Floor screen snapshot: open requests and every seated table's orders (polled). */
export const GET = route(async (req) => {
  const staff = await requireStaff(req, "floor");
  return json(await getFloorSnapshot(staff));
});
