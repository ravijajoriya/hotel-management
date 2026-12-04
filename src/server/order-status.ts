import type { ActorType, OrderItemStatus, OrderStatus } from "@/generated/prisma/client";
import type { Tx } from "./db";
import { computeTotals } from "./money";

/** Items that still count towards the order (and its bill). */
export const BILLABLE_ITEM_STATUSES: OrderItemStatus[] = ["queued", "accepted", "cooking", "ready", "served"];

/**
 * Order status is derived from its items, so items in one order can finish at different times:
 * - no billable items left → cancelled
 * - all served → served; all ready or served → ready
 * - any cooking/ready/served → in_preparation; any accepted → accepted; otherwise submitted
 * Rejected (kitchen-unavailable) items are pending a staff decision and do not hold the order back.
 */
export function deriveOrderStatus(itemStatuses: OrderItemStatus[]): OrderStatus {
  const active = itemStatuses.filter((s) => BILLABLE_ITEM_STATUSES.includes(s));
  if (active.length === 0) return itemStatuses.includes("rejected") ? "submitted" : "cancelled";
  if (active.every((s) => s === "served")) return "served";
  if (active.every((s) => s === "ready" || s === "served")) return "ready";
  if (active.some((s) => s === "cooking" || s === "ready" || s === "served")) return "in_preparation";
  if (active.some((s) => s === "accepted")) return "accepted";
  return "submitted";
}

export type Actor = { type: ActorType; userId: string | null };

/**
 * Recompute an order's status and totals from its items inside the caller's transaction,
 * writing an order status event when the status changes. Call after any item change.
 */
export async function syncOrder(tx: Tx, orderId: string, actor: Actor, note?: string) {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  const status = deriveOrderStatus(order.items.map((i) => i.status));
  const totals = computeTotals(
    order.items.filter((i) => BILLABLE_ITEM_STATUSES.includes(i.status)).map((i) => i.lineTotal),
    { taxRate: order.taxRate, serviceFeeRate: order.serviceFeeRate, pricesIncludeTax: order.pricesIncludeTax },
  );
  const changed =
    status !== order.status ||
    !totals.subtotal.equals(order.subtotal) ||
    !totals.tax.equals(order.tax) ||
    !totals.serviceFee.equals(order.serviceFee) ||
    !totals.total.equals(order.total);
  if (!changed) return order;
  const updated = await tx.order.update({
    where: { id: orderId },
    data: { status, ...totals, version: { increment: 1 } },
  });
  if (status !== order.status) {
    await tx.orderStatusEvent.create({
      data: { orderId, fromStatus: order.status, toStatus: status, actorType: actor.type, actorUserId: actor.userId, note },
    });
  }
  return updated;
}
