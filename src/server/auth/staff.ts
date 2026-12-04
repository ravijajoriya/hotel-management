import type { NextRequest, NextResponse } from "next/server";
import type { StaffRole } from "@/generated/prisma/client";
import { db } from "../db";
import { forbidden, unauthorized } from "../errors";
import { signPayload, verifyPassword, verifyPayload } from "../crypto";

export const STAFF_COOKIE = "hq_staff";
const STAFF_SESSION_TTL = 60 * 60 * 12; // 12 hours: one shift

/** What each capability allows. Admin and manager can do everything floor/kitchen staff can. */
export const PERMISSIONS = {
  kitchen: ["kitchen", "manager", "admin"],
  floor: ["waiter", "manager", "admin"],
  manage: ["manager", "admin"],
} as const satisfies Record<string, readonly StaffRole[]>;

export type Capability = keyof typeof PERMISSIONS;

export type StaffContext = {
  userId: string;
  name: string;
  email: string;
  hotelId: string;
  hotelName: string;
  timezone: string;
  currencyCode: string;
  role: StaffRole;
};

type StaffCookie = { uid: string; hid: string };

export function can(role: StaffRole, capability: Capability): boolean {
  return (PERMISSIONS[capability] as readonly StaffRole[]).includes(role);
}

/**
 * Resolve the signed-in staff member from a cookie value. Membership, user and hotel
 * are re-read on every call so deactivation or role changes take effect immediately.
 */
export async function getStaffFromCookie(cookieValue: string | undefined): Promise<StaffContext | null> {
  const payload = verifyPayload<StaffCookie>(cookieValue);
  if (!payload?.uid || !payload.hid) return null;
  const membership = await db.hotelMembership.findUnique({
    where: { hotelId_userId: { hotelId: payload.hid, userId: payload.uid } },
    include: { user: true, hotel: true },
  });
  if (!membership || !membership.isActive || !membership.user.isActive || !membership.hotel.isActive) {
    return null;
  }
  return {
    userId: membership.userId,
    name: membership.user.name,
    email: membership.user.email,
    hotelId: membership.hotelId,
    hotelName: membership.hotel.name,
    timezone: membership.hotel.timezone,
    currencyCode: membership.hotel.currencyCode,
    role: membership.role,
  };
}

/** Route-handler guard: require a signed-in staff member with one of the capabilities. */
export async function requireStaff(req: NextRequest, ...capabilities: Capability[]): Promise<StaffContext> {
  const staff = await getStaffFromCookie(req.cookies.get(STAFF_COOKIE)?.value);
  if (!staff) throw unauthorized();
  if (capabilities.length && !capabilities.some((c) => can(staff.role, c))) throw forbidden();
  return staff;
}

/** Check credentials and pick the hotel membership to sign in to. */
export async function authenticate(email: string, password: string, hotelId?: string) {
  const user = await db.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    include: { memberships: { where: { isActive: true, hotel: { isActive: true } }, include: { hotel: true } } },
  });
  // Always run the hash check so response time does not reveal whether the email exists.
  const ok = await verifyPassword(password, user?.passwordHash ?? "scrypt$AAAA$AAAA");
  if (!user || !ok || !user.isActive) throw unauthorized("Email or password is incorrect");
  const membership = hotelId ? user.memberships.find((m) => m.hotelId === hotelId) : user.memberships[0];
  if (!membership) throw forbidden("This account has no active access to a hotel");
  return { user, membership };
}

export function setStaffCookie(res: NextResponse, userId: string, hotelId: string) {
  res.cookies.set(STAFF_COOKIE, signPayload({ uid: userId, hid: hotelId }, STAFF_SESSION_TTL), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STAFF_SESSION_TTL,
  });
}

export function clearStaffCookie(res: NextResponse) {
  res.cookies.set(STAFF_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}
