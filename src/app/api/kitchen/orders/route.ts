import { requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";
import { getKitchenQueue } from "@/server/kitchen";

/** Live kitchen queue (polled by the kitchen display). */
export const GET = route(async (req) => {
  const staff = await requireStaff(req, "kitchen");
  return json({ serverTime: new Date().toISOString(), tickets: await getKitchenQueue(staff.hotelId) });
});
