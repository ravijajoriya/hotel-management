import { requireGuest } from "@/server/guest";
import { clientIp, json, parseBody, route } from "@/server/http";
import { rateLimit } from "@/server/rate-limit";
import { createRequestInput, createServiceRequest, listGuestRequests } from "@/server/service-requests";

/** Call waiter, clean table, water, cutlery, bill, cancel an item, or other. */
export const POST = route(async (req) => {
  rateLimit(`guest-request:${clientIp(req)}`, 20, 60_000);
  const guest = await requireGuest(req);
  const { request, deduplicated } = await createServiceRequest(guest, await parseBody(req, createRequestInput));
  return json({ request, deduplicated }, { status: deduplicated ? 200 : 201 });
});

/** This table session's requests and their status. */
export const GET = route(async (req) => {
  rateLimit(`guest-read:${clientIp(req)}`, 240, 60_000);
  const guest = await requireGuest(req);
  return json({ requests: await listGuestRequests(guest) });
});
