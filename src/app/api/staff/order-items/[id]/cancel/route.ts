import { requireStaff } from "@/server/auth/staff";
import { cancelItemInput, cancelOrderItem } from "@/server/cancellation";
import { idParam, json, parseBody, route } from "@/server/http";
import { serializeStaffItem } from "@/server/kitchen";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Staff-only item cancellation (waiter / manager / admin). Requires a reason; items being
 * cooked or ready need `confirmInProgress`. There is intentionally no guest cancel endpoint.
 */
export const POST = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "floor");
  const id = await idParam(params);
  return json({ item: serializeStaffItem(await cancelOrderItem(staff, id, await parseBody(req, cancelItemInput))) });
});
