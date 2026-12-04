import { requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";
import { listStaffRequests } from "@/server/service-requests";

/** Unresolved requests (default) or those closed in the last two hours (?scope=recent). */
export const GET = route(async (req) => {
  const staff = await requireStaff(req, "floor");
  const scope = req.nextUrl.searchParams.get("scope") === "recent" ? "recent" : "open";
  return json({ requests: await listStaffRequests(staff, scope) });
});
