import { can, requireStaff } from "@/server/auth/staff";
import { json, route } from "@/server/http";

export const GET = route(async (req) => {
  const staff = await requireStaff(req);
  return json({
    user: { id: staff.userId, name: staff.name, email: staff.email },
    hotel: { id: staff.hotelId, name: staff.hotelName, timezone: staff.timezone, currencyCode: staff.currencyCode },
    role: staff.role,
    capabilities: {
      kitchen: can(staff.role, "kitchen"),
      floor: can(staff.role, "floor"),
      manage: can(staff.role, "manage"),
    },
  });
});
