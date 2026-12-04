import { requireStaff } from "@/server/auth/staff";
import { idParam, json, route } from "@/server/http";
import { issueQrToken, revokeQrTokens } from "@/server/tables";

type Ctx = { params: Promise<{ id: string }> };

/** Issue a new QR (revokes the old one). The link/SVG is shown once for printing. */
export const POST = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json(await issueQrToken(staff, id), { status: 201 });
});

/** Revoke the table's QR without issuing a new one. */
export const DELETE = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  return json(await revokeQrTokens(staff, id));
});
