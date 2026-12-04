import { requireStaff } from "@/server/auth/staff";
import { idParam, json, route } from "@/server/http";
import { acceptTicket } from "@/server/kitchen";

type Ctx = { params: Promise<{ id: string }> };

/** Accept every new item on a ticket; records who accepted it and when. */
export const POST = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "kitchen");
  return json(await acceptTicket(staff, await idParam(params)));
});
