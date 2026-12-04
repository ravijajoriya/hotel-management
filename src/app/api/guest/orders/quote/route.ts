import { requireGuest } from "@/server/guest";
import { clientIp, json, parseBody, route } from "@/server/http";
import { quoteCart, quoteInput } from "@/server/ordering";
import { rateLimit } from "@/server/rate-limit";

/** Cart review: re-validate availability and calculate totals on the server. */
export const POST = route(async (req) => {
  rateLimit(`guest-quote:${clientIp(req)}`, 60, 60_000);
  const guest = await requireGuest(req);
  return json(await quoteCart(guest, await parseBody(req, quoteInput)));
});
