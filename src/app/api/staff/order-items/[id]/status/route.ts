import { requireStaff } from "@/server/auth/staff";
import { forbidden } from "@/server/errors";
import { idParam, json, parseBody, route } from "@/server/http";
import { changeItemStatus, itemStatusInput, serializeStaffItem } from "@/server/kitchen";

type Ctx = { params: Promise<{ id: string }> };

const FLOOR_TARGETS = ["served", "queued"];

/** Floor item transitions: mark a ready item served, or send an unavailable item back to the kitchen. */
export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "floor");
  const id = await idParam(params);
  const input = await parseBody(req, itemStatusInput);
  if (!FLOOR_TARGETS.includes(input.status)) throw forbidden("Use the kitchen screen for this action");
  return json({ item: serializeStaffItem(await changeItemStatus(staff, id, input)) });
});
