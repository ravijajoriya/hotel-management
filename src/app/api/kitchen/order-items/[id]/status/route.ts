import { requireStaff } from "@/server/auth/staff";
import { forbidden } from "@/server/errors";
import { idParam, json, parseBody, route } from "@/server/http";
import { changeItemStatus, itemStatusInput, serializeStaffItem } from "@/server/kitchen";

type Ctx = { params: Promise<{ id: string }> };

const KITCHEN_TARGETS = ["accepted", "cooking", "ready", "rejected"];

/** Kitchen item transitions: accept, cooking, ready, or unavailable (rejected, with reason). */
export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "kitchen");
  const id = await idParam(params);
  const input = await parseBody(req, itemStatusInput);
  if (!KITCHEN_TARGETS.includes(input.status)) throw forbidden("Use the floor screen for this action");
  return json({ item: serializeStaffItem(await changeItemStatus(staff, id, input)) });
});
