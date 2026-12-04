import type { NextRequest, NextResponse } from "next/server";
import { db } from "./db";
import { signPayload, verifyPayload } from "./crypto";
import { AppError } from "./errors";
import { resolveQrToken } from "./tables";

export const GUEST_COOKIE = "hq_guest";
const GUEST_SESSION_TTL = 60 * 60 * 8; // 8 hours

type GuestCookie = { sid: string; qid: string };

export type GuestContext = {
  sessionId: string;
  tableId: string;
  tableLabel: string;
  hotelId: string;
  hotelName: string;
  currencyCode: string;
  timezone: string;
};

const invalidQr = () =>
  new AppError(401, "QR_INVALID", "This QR code is not active. Please ask a member of staff for help.");

/**
 * Open (or join) the table's shared session from a scanned QR token. The table comes
 * only from the token, never from a client-supplied table number.
 */
export async function openGuestSession(rawToken: string, existingCookie?: string) {
  const token = await resolveQrToken(rawToken);
  if (!token) throw invalidQr();
  const table = token.table;

  // Keep the guest's current session if it is still open for this same table.
  const current = verifyPayload<GuestCookie>(existingCookie);
  if (current?.sid) {
    const s = await db.tableSession.findFirst({
      where: { id: current.sid, tableId: table.id, closedAt: null },
    });
    if (s) return { sessionId: s.id, qrTokenId: token.id };
  }

  // Serialize per table so two guests scanning at once join one session.
  const session = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM dining_tables WHERE id = ${table.id}::uuid FOR UPDATE`;
    const open = await tx.tableSession.findFirst({
      where: { tableId: table.id, closedAt: null },
      orderBy: { openedAt: "desc" },
    });
    if (open) return open;
    return tx.tableSession.create({
      data: { hotelId: table.hotelId, tableId: table.id, qrTokenId: token.id },
    });
  });
  return { sessionId: session.id, qrTokenId: token.id };
}

export function setGuestCookie(res: NextResponse, sessionId: string, qrTokenId: string) {
  res.cookies.set(GUEST_COOKIE, signPayload({ sid: sessionId, qid: qrTokenId }, GUEST_SESSION_TTL), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GUEST_SESSION_TTL,
  });
}

/** Resolve the guest from the cookie: session must be open and the scanned QR not revoked. */
export async function getGuestFromCookie(cookieValue: string | undefined): Promise<GuestContext | null> {
  const payload = verifyPayload<GuestCookie>(cookieValue);
  if (!payload?.sid || !payload.qid) return null;
  const [session, qr] = await Promise.all([
    db.tableSession.findUnique({
      where: { id: payload.sid },
      include: { table: true, hotel: true },
    }),
    db.qrToken.findUnique({ where: { id: payload.qid } }),
  ]);
  if (!session || session.closedAt || !session.table.isActive || !session.hotel.isActive) return null;
  if (!qr || qr.revokedAt || qr.tableId !== session.tableId) return null;
  return {
    sessionId: session.id,
    tableId: session.tableId,
    tableLabel: session.table.label,
    hotelId: session.hotelId,
    hotelName: session.hotel.name,
    currencyCode: session.hotel.currencyCode,
    timezone: session.hotel.timezone,
  };
}

export async function requireGuest(req: NextRequest): Promise<GuestContext> {
  const guest = await getGuestFromCookie(req.cookies.get(GUEST_COOKIE)?.value);
  if (!guest) {
    throw new AppError(
      401,
      "GUEST_SESSION_INVALID",
      "Your table session has ended or the QR code changed. Please scan the table QR code again.",
    );
  }
  return guest;
}
