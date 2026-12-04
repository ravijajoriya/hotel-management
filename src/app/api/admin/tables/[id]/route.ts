import { requireStaff } from "@/server/auth/staff";
import { idParam, json, parseBody, route } from "@/server/http";
import { tableInput, updateTable } from "@/server/tables";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route<Ctx>(async (req, { params }) => {
  const staff = await requireStaff(req, "manage");
  const id = await idParam(params);
  const input = await parseBody(req, tableInput.partial());
  return json({ table: await updateTable(staff, id, input) });
});
