import type { Prisma } from "@/generated/prisma/client";
import type { Tx } from "./db";
import { db } from "./db";

type AuditInput = {
  hotelId: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Prisma.InputJsonValue;
};

/** Record a sensitive management edit. Pass `tx` to keep it in the same transaction as the change. */
export async function audit(input: AuditInput, tx: Tx = db) {
  await tx.auditLog.create({
    data: {
      hotelId: input.hotelId,
      actorUserId: input.actorUserId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      details: input.details,
    },
  });
}
