import { clearStaffCookie } from "@/server/auth/staff";
import { json, route } from "@/server/http";

export const POST = route(async () => {
  const res = json({ ok: true });
  clearStaffCookie(res);
  return res;
});
