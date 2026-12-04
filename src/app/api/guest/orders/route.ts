import { requireGuest } from "@/server/guest";
import { clientIp, json, parseBody, route } from "@/server/http";
import { listSessionOrders, placeOrder, placeOrderInput } from "@/server/ordering";
import { rateLimit } from "@/server/rate-limit";

/** Place an order. Idempotent per (table session, idempotency key). */
export const POST = route(async (req) => {
  rateLimit(`guest-order:${clientIp(req)}`, 20, 60_000);
  const guest = await requireGuest(req);
  const { order, replayed } = await placeOrder(guest, await parseBody(req, placeOrderInput));
  return json({ order, replayed }, { status: replayed ? 200 : 201 });
});

/** Orders placed in this table session. */
export const GET = route(async (req) => {
  rateLimit(`guest-read:${clientIp(req)}`, 240, 60_000);
  const guest = await requireGuest(req);
  return json({ orders: await listSessionOrders(guest) });
});
