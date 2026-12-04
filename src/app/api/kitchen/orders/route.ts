import { requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";
import { recentCancellations } from "@/server/cancellation";
import { getKitchenQueue } from "@/server/kitchen";

/** Live kitchen queue plus items cancelled in the last 20 minutes (polled by the kitchen display). */
export const GET = route(async (req) => {
  const staff = await requireStaff(req, "kitchen");
  const [tickets, cancellations] = await Promise.all([getKitchenQueue(staff.hotelId), recentCancellations(staff.hotelId)]);
  return json({ serverTime: new Date().toISOString(), tickets, cancellations });
});
