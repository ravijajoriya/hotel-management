import { z } from "zod";
import { authenticate, setStaffCookie } from "@/server/auth/staff";
import { clientIp, json, parseBody, route } from "@/server/http";
import { rateLimit } from "@/server/rate-limit";

const schema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
  hotelId: z.string().uuid().optional(),
});

export const POST = route(async (req) => {
  rateLimit(`login:${clientIp(req)}`, 10, 60_000);
  const { email, password, hotelId } = await parseBody(req, schema);
  const { user, membership } = await authenticate(email, password, hotelId);
  const res = json({
    user: { id: user.id, name: user.name, email: user.email },
    hotel: { id: membership.hotelId, name: membership.hotel.name },
    role: membership.role,
  });
  setStaffCookie(res, user.id, membership.hotelId);
  return res;
});
