import { requireStaff } from "@/server/auth/staff";
import { json, parseBody, route } from "@/server/http";
import { createTable, listTables, tableInput } from "@/server/tables";

export const GET = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  return json({ tables: await listTables(staff.hotelId) });
});

export const POST = route(async (req) => {
  const staff = await requireStaff(req, "manage");
  const input = await parseBody(req, tableInput);
  return json({ table: await createTable(staff, input) }, { status: 201 });
});
