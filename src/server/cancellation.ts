import { z } from "zod";
import type { OrderItemStatus } from "@/generated/prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { conflict, notFound, staleVersion } from "./errors";
import { syncOrder } from "./order-status";
import type { StaffContext } from "./auth/staff";

/** Statuses a staff member can cancel from. Served food goes through a manager adjustment later. */
const CANCELLABLE: OrderItemStatus[] = ["queued", "accepted", "cooking", "ready", "rejected"];
/** Food is already being made: the waiter must confirm they've checked with the kitchen. */
const IN_PROGRESS: OrderItemStatus[] = ["cooking", "ready"];

export const cancelItemInput = z.object({
  reason: z.string().trim().min(3, "Please give a reason (at least 3 characters)").max(300),
  expectedVersion: z.number().int().min(0),
  confirmInProgress: z.boolean().optional(),
  serviceRequestId: z.string().uuid().optional(),
});

/**
 * Staff-only cancellation of one order item. There is deliberately no guest equivalent:
 * guests ask a waiter (or send a cancel request) and the waiter does it here.
 * In one transaction: version check, item → cancelled with actor/time/reason, status event,
 * audit entry, order status + totals recalculated, and any open cancel request for the item resolved.
 * The kitchen queue drops the item on its next poll and shows it under "Cancelled".
 */
export async function cancelOrderItem(staff: StaffContext, itemId: string, input: z.infer<typeof cancelItemInput>) {
  return db.$transaction(async (tx) => {
    const item = await tx.orderItem.findFirst({
      where: { id: itemId, order: { hotelId: staff.hotelId } },
      include: { order: { select: { id: true, orderNumber: true } } },
    });
    if (!item) throw notFound("Order item");
    if (item.status === "served") {
      throw conflict("NOT_CANCELLABLE", "This item has already been served and can't be cancelled. A manager can make an adjustment on the bill.");
    }
    if (item.status === "cancelled") throw conflict("NOT_CANCELLABLE", "This item is already cancelled");
    if (!CANCELLABLE.includes(item.status)) throw conflict("NOT_CANCELLABLE", `An item that is ${item.status} can't be cancelled`);
    if (IN_PROGRESS.includes(item.status) && !input.confirmInProgress) {
      throw conflict(
        "CONFIRM_REQUIRED",
        item.status === "cooking" ? "The kitchen is already cooking this item. Confirm to cancel it anyway." : "This item is ready. Confirm to cancel it anyway.",
        { status: item.status },
      );
    }

    const now = new Date();
    const { count } = await tx.orderItem.updateMany({
      where: { id: item.id, version: input.expectedVersion, status: item.status },
      data: {
        status: "cancelled",
        cancellationReason: input.reason,
        cancelledById: staff.userId,
        cancelledAt: now,
        version: { increment: 1 },
      },
    });
    if (count === 0) throw staleVersion();

    await tx.orderItemStatusEvent.create({
      data: {
        orderItemId: item.id,
        fromStatus: item.status,
        toStatus: "cancelled",
        actorType: "staff",
        actorUserId: staff.userId,
        reason: input.reason,
      },
    });
    await audit(
      {
        hotelId: staff.hotelId,
        actorUserId: staff.userId,
        action: "order_item.cancel",
        entityType: "order_item",
        entityId: item.id,
        details: {
          orderNumber: item.order.orderNumber,
          item: item.itemNameSnapshot,
          quantity: item.quantity,
          fromStatus: item.status,
          reason: input.reason,
          lineTotal: item.lineTotal.toFixed(2),
        },
      },
      tx,
    );
    await syncOrder(tx, item.order.id, { type: "staff", userId: staff.userId }, `Item cancelled: ${item.itemNameSnapshot}`);

    // Close the guest's cancel request(s) for this item, if any.
    const openRequests = await tx.serviceRequest.findMany({
      where: {
        hotelId: staff.hotelId,
        status: { in: ["open", "acknowledged", "in_progress"] },
        OR: [{ orderItemId: item.id, type: "cancel_item" }, ...(input.serviceRequestId ? [{ id: input.serviceRequestId }] : [])],
      },
    });
    for (const r of openRequests) {
      await tx.serviceRequest.update({
        where: { id: r.id },
        data: {
          status: "resolved",
          resolvedAt: now,
          acknowledgedAt: r.acknowledgedAt ?? now,
          assignedToId: r.assignedToId ?? staff.userId,
          version: { increment: 1 },
        },
      });
      await tx.serviceRequestEvent.create({
        data: { requestId: r.id, actorType: "staff", actorUserId: staff.userId, fromStatus: r.status, toStatus: "resolved", note: `Item cancelled: ${input.reason}` },
      });
    }

    return tx.orderItem.findUniqueOrThrow({ where: { id: item.id } });
  });
}

/** Cancellations in the last few minutes, so the kitchen display can call them out. */
export async function recentCancellations(hotelId: string, minutes = 20) {
  const since = new Date(Date.now() - minutes * 60 * 1000);
  const items = await db.orderItem.findMany({
    where: { status: "cancelled", cancelledAt: { gte: since }, order: { hotelId } },
    orderBy: { cancelledAt: "desc" },
    take: 30,
    include: {
      order: { select: { orderNumber: true, table: { select: { label: true } } } },
      statusEvents: { where: { toStatus: "cancelled" }, take: 1, select: { fromStatus: true } },
    },
  });
  return items.map((i) => ({
    id: i.id,
    name: i.itemNameSnapshot,
    quantity: i.quantity,
    orderNumber: i.order.orderNumber,
    tableLabel: i.order.table.label,
    reason: i.cancellationReason,
    fromStatus: i.statusEvents[0]?.fromStatus ?? null,
    cancelledAt: i.cancelledAt!.toISOString(),
  }));
}
