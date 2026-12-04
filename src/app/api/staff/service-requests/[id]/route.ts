import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { actOnRequest, requestActionInput } from "@/server/service-requests";

type Ctx = { params: Promise<{ id: string }> };

/** Acknowledge, start, resolve or dismiss a request (version-checked). */
export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "floor");
  const id = await idParam(params);
  const request = await actOnRequest(staff, id, await parseBody(req, requestActionInput));
  return json({ request: { id: request.id, status: request.status, version: request.version } });
});
