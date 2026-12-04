import { requireGuest } from "@/server/guest";
import { clientIp, idParam, json, route } from "@/server/http";
import { getSessionOrder } from "@/server/ordering";
import { rateLimit } from "@/server/rate-limit";

type Ctx = { params: Promise<{ id: string }> };

/** One order, only if it belongs to the guest's table session. */
export const GET = route<Ctx>(async (req, { params }) => {
  rateLimit(`guest-read:${clientIp(req)}`, 240, 60_000);
  const guest = await requireGuest(req);
  const id = await idParam(params);
  return json({ order: await getSessionOrder(guest, id) });
});
