import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { kitchenNoteInput, serializeStaffItem, setKitchenNote } from "@/server/kitchen";

type Ctx = { params: Promise<{ id: string }> };

/** Staff-only kitchen note on an item. */
export const POST = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "kitchen");
  const id = await idParam(params);
  return json({ item: serializeStaffItem(await setKitchenNote(staff, id, await parseBody(req, kitchenNoteInput))) });
});
