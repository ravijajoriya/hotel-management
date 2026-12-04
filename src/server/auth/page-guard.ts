import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { STAFF_COOKIE, can, getStaffFromCookie, type Capability } from "./staff";

/** For server-rendered staff pages: redirect to sign-in, or to the dashboard if not permitted. */
export async function requireStaffPage(...capabilities: Capability[]) {
  const staff = await getStaffFromCookie((await cookies()).get(STAFF_COOKIE)?.value);
  if (!staff) redirect("/login");
  if (capabilities.length && !capabilities.some((c) => can(staff.role, c))) redirect("/dashboard");
  return staff;
}
