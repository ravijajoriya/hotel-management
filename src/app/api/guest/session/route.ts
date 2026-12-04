import { z } from "zod";
import { GUEST_COOKIE, openGuestSession, requireGuest, setGuestCookie } from "@/server/guest";
import { clientIp, json, parseBody, route } from "@/server/http";
import { AppError } from "@/server/errors";
import { logWarn } from "@/server/log";
import { rateLimit } from "@/server/rate-limit";

const schema = z.object({ token: z.string().min(20).max(100) });

/** Scan: resolve the QR token server-side and open/join the table's shared session. */
export const POST = route(async (req) => {
  rateLimit(`guest-session:${clientIp(req)}`, 30, 60_000);
  const { token } = await parseBody(req, schema);
  const { sessionId, qrTokenId } = await openGuestSession(token, req.cookies.get(GUEST_COOKIE)?.value).catch((err) => {
    // Repeated invalid scans from one IP may be someone guessing tokens; the raw token is never logged.
    if (err instanceof AppError && err.code === "QR_INVALID") logWarn("qr_invalid", { ip: clientIp(req) });
    throw err;
  });
  const res = json({ ok: true });
  setGuestCookie(res, sessionId, qrTokenId);
  return res;
});

/** Current guest session: table label and hotel name only (no internal staff data). */
export const GET = route(async (req) => {
  rateLimit(`guest-read:${clientIp(req)}`, 240, 60_000);
  const guest = await requireGuest(req);
  return json({
    table: { label: guest.tableLabel },
    hotel: { name: guest.hotelName, currencyCode: guest.currencyCode, timezone: guest.timezone },
  });
});
