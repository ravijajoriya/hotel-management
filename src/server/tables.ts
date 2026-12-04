import QRCode from "qrcode";
import { z } from "zod";
import { db } from "./db";
import { audit } from "./audit";
import { randomToken, sha256 } from "./crypto";
import { conflict, notFound } from "./errors";
import type { StaffContext } from "./auth/staff";

export const tableInput = z.object({
  label: z.string().trim().min(1).max(40),
  area: z.string().trim().max(60).optional().nullable(),
  capacity: z.number().int().min(1).max(100).optional().nullable(),
  isActive: z.boolean().optional(),
});

export function guestUrl(rawToken: string): string {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/t/${rawToken}`;
}

export async function listTables(hotelId: string) {
  const tables = await db.diningTable.findMany({
    where: { hotelId },
    orderBy: [{ area: "asc" }, { label: "asc" }],
    include: {
      qrTokens: { where: { revokedAt: null }, select: { id: true, createdAt: true } },
      sessions: { where: { closedAt: null }, select: { id: true, openedAt: true } },
    },
  });
  return tables.map((t) => ({
    id: t.id,
    label: t.label,
    area: t.area,
    capacity: t.capacity,
    isActive: t.isActive,
    activeQr: t.qrTokens[0] ? { id: t.qrTokens[0].id, createdAt: t.qrTokens[0].createdAt } : null,
    openSession: t.sessions[0] ?? null,
  }));
}

export async function createTable(staff: StaffContext, input: z.infer<typeof tableInput>) {
  const exists = await db.diningTable.findUnique({
    where: { hotelId_label: { hotelId: staff.hotelId, label: input.label } },
  });
  if (exists) throw conflict("DUPLICATE_LABEL", `A table named "${input.label}" already exists`);
  const table = await db.diningTable.create({
    data: {
      hotelId: staff.hotelId,
      label: input.label,
      area: input.area ?? null,
      capacity: input.capacity ?? null,
      isActive: input.isActive ?? true,
    },
  });
  await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "table.create", entityType: "table", entityId: table.id });
  return table;
}

export async function updateTable(staff: StaffContext, tableId: string, input: Partial<z.infer<typeof tableInput>>) {
  const table = await db.diningTable.findFirst({ where: { id: tableId, hotelId: staff.hotelId } });
  if (!table) throw notFound("Table");
  if (input.label && input.label !== table.label) {
    const clash = await db.diningTable.findUnique({
      where: { hotelId_label: { hotelId: staff.hotelId, label: input.label } },
    });
    if (clash) throw conflict("DUPLICATE_LABEL", `A table named "${input.label}" already exists`);
  }
  const updated = await db.diningTable.update({ where: { id: table.id }, data: input });
  await audit({
    hotelId: staff.hotelId,
    actorUserId: staff.userId,
    action: "table.update",
    entityType: "table",
    entityId: table.id,
    details: input,
  });
  return updated;
}

/**
 * Issue a new QR token for a table, revoking any previous one. The raw token is returned
 * once (for printing) and only its hash is stored, so a lost QR is replaced, not re-shown.
 */
export async function issueQrToken(staff: StaffContext, tableId: string) {
  const table = await db.diningTable.findFirst({ where: { id: tableId, hotelId: staff.hotelId } });
  if (!table) throw notFound("Table");
  const raw = randomToken(32);
  await db.$transaction(async (tx) => {
    await tx.qrToken.updateMany({ where: { tableId, revokedAt: null }, data: { revokedAt: new Date() } });
    const token = await tx.qrToken.create({ data: { tableId, tokenHash: sha256(raw) } });
    await audit(
      { hotelId: staff.hotelId, actorUserId: staff.userId, action: "qr.issue", entityType: "table", entityId: tableId, details: { qrTokenId: token.id } },
      tx,
    );
  });
  const url = guestUrl(raw);
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { tableId, label: table.label, url, svg };
}

export async function revokeQrTokens(staff: StaffContext, tableId: string) {
  const table = await db.diningTable.findFirst({ where: { id: tableId, hotelId: staff.hotelId } });
  if (!table) throw notFound("Table");
  const { count } = await db.qrToken.updateMany({
    where: { tableId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await audit({ hotelId: staff.hotelId, actorUserId: staff.userId, action: "qr.revoke", entityType: "table", entityId: tableId, details: { revoked: count } });
  return { revoked: count };
}

/** Resolve a raw QR token to its active table. Returns null for unknown, revoked or inactive. */
export async function resolveQrToken(rawToken: string) {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 100) return null;
  const token = await db.qrToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { table: { include: { hotel: true } } },
  });
  if (!token || token.revokedAt || !token.table.isActive || !token.table.hotel.isActive) return null;
  return token;
}

/** Staff closes the table's open session (guests leave). Old guest cookies stop working. */
export async function closeTableSession(staff: StaffContext, tableId: string) {
  const table = await db.diningTable.findFirst({ where: { id: tableId, hotelId: staff.hotelId } });
  if (!table) throw notFound("Table");
  const { count } = await db.tableSession.updateMany({
    where: { tableId, hotelId: staff.hotelId, closedAt: null },
    data: { closedAt: new Date() },
  });
  return { closed: count };
}
