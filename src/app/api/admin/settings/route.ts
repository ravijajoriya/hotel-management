import { requireStaff } from "@/server/auth/staff";
import { json, parseBody, route } from "@/server/http";
import { getSettings, settingsInput, updateSettings } from "@/server/settings";

export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ settings: await getSettings(staff.hotelId) });
});

export const PATCH = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ settings: await updateSettings(staff, await parseBody(req, settingsInput)) });
});
