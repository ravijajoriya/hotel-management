import { requireGuest } from "@/server/guest";
import { clientIp, json, route } from "@/server/http";
import { getGuestMenu } from "@/server/menu";
import { rateLimit } from "@/server/rate-limit";

/** Menu for the hotel resolved from the guest's QR session (never from a client parameter). */
export const GET = route(async (req) => {
  rateLimit(`guest-read:${clientIp(req)}`, 240, 60_000);
  const guest = await requireGuest(req);
  return json({ currencyCode: guest.currencyCode, categories: await getGuestMenu(guest.hotelId) });
});
