import { z } from "zod";
import type { OrderItemStatus } from "@/generated/prisma/client";
import { db, Prisma } from "./db";
import { badRequest, conflict, forbidden, notFound, staleVersion } from "./errors";
import { money } from "./money";
import { syncOrder } from "./order-status";
import { can, type Capability, type StaffContext } from "./auth/staff";
import type { SelectedOptionSnapshot } from "./menu";

/**
 * Legal item transitions and who may make them. Kitchen moves food through the line; floor
 * staff mark it served, or put an "unavailable" item back in the queue after speaking to the
 * guest. Cancellation is a separate, audited staff action (see staff cancellation).
 */
const TRANSITIONS: { from: OrderItemStatus[]; to: OrderItemStatus; who: Capability; reasonRequired?: boolean }[] = [
  { from: ["queued"], to: "accepted", who: "kitchen" },
  { from: ["accepted"], to: "cooking", who: "kitchen" },
  { from: ["cooking"], to: "ready", who: "kitchen" },
  { from: ["queued", "accepted", "cooking"], to: "rejected", who: "kitchen", reasonRequired: true },
  { from: ["ready"], to: "served", who: "floor" },
  { from: ["rejected"], to: "queued", who: "floor" },
];

export function findTransition(from: OrderItemStatus, to: OrderItemStatus) {
  return TRANSITIONS.find((t) => t.to === to && t.from.includes(from)) ?? null;
}

const TIMESTAMP_FIELD: Partial<Record<OrderItemStatus, "acceptedAt" | "cookingAt" | "readyAt" | "servedAt">> = {
  accepted: "acceptedAt",
  cooking: "cookingAt",
  ready: "readyAt",
  served: "servedAt",
};

export const itemStatusInput = z.object({
  status: z.enum(["accepted", "cooking", "ready", "rejected", "served", "queued"]),
  expectedVersion: z.number().int().min(0),
  reason: z.string().trim().max(300).optional(),
});

/**
 * Move one order item to a new status. Validates the transition and the caller's role,
 * checks the version (optimistic concurrency), and writes the item event, order status and
 * totals in one transaction.
 */
export async function changeItemStatus(staff: StaffContext, itemId: string, input: z.infer<typeof itemStatusInput>) {
  return db.$transaction(async (tx) => {
    const item = await tx.orderItem.findFirst({
      where: { id: itemId, order: { hotelId: staff.hotelId } },
      include: { order: { select: { id: true, acceptedById: true } } },
    });
    if (!item) throw notFound("Order item");

    const transition = findTransition(item.status, input.status);
    if (!transition) {
      throw conflict("ILLEGAL_TRANSITION", `An item that is ${item.status} cannot be marked ${input.status}`);
    }
    if (!can(staff.role, transition.who)) throw forbidden();
    if (transition.reasonRequired && !input.reason) throw badRequest("Please give a reason");

    const now = new Date();
    const stamp = TIMESTAMP_FIELD[input.status];
    const { count } = await tx.orderItem.updateMany({
      where: { id: item.id, version: input.expectedVersion, status: item.status },
      data: {
        status: input.status,
        version: { increment: 1 },
        ...(stamp && { [stamp]: now }),
        // Requeueing a rejected item starts its kitchen timeline again.
        ...(input.status === "queued" && { acceptedAt: null, cookingAt: null, readyAt: null }),
      },
    });
    if (count === 0) throw staleVersion();

    await tx.orderItemStatusEvent.create({
      data: {
        orderItemId: item.id,
        fromStatus: item.status,
        toStatus: input.status,
        actorType: "staff",
        actorUserId: staff.userId,
        reason: input.reason ?? null,
      },
    });
    if (input.status === "accepted" && !item.order.acceptedById) {
      await tx.order.update({ where: { id: item.order.id }, data: { acceptedById: staff.userId, acceptedAt: now } });
    }
    await syncOrder(tx, item.order.id, { type: "staff", userId: staff.userId });
    return tx.orderItem.findUniqueOrThrow({ where: { id: item.id } });
  });
}

/** Accept a whole ticket: every queued item becomes accepted, recording who accepted it. */
export async function acceptTicket(staff: StaffContext, orderId: string) {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, hotelId: staff.hotelId }, include: { items: true } });
    if (!order) throw notFound("Order");
    const queued = order.items.filter((i) => i.status === "queued");
    if (queued.length === 0) throw conflict("NOTHING_TO_ACCEPT", "This ticket has no new items to accept");
    const now = new Date();
    for (const item of queued) {
      // Status guard instead of version: accepting is idempotent and safe to race.
      const { count } = await tx.orderItem.updateMany({
        where: { id: item.id, status: "queued" },
        data: { status: "accepted", acceptedAt: now, version: { increment: 1 } },
      });
      if (count === 1) {
        await tx.orderItemStatusEvent.create({
          data: { orderItemId: item.id, fromStatus: "queued", toStatus: "accepted", actorType: "staff", actorUserId: staff.userId },
        });
      }
    }
    if (!order.acceptedById) {
      await tx.order.update({ where: { id: order.id }, data: { acceptedById: staff.userId, acceptedAt: now } });
    }
    await syncOrder(tx, order.id, { type: "staff", userId: staff.userId });
    return { accepted: queued.length };
  });
}

export const kitchenNoteInput = z.object({
  kitchenNote: z.string().trim().max(300),
  expectedVersion: z.number().int().min(0),
});

/** Staff-only note on an item (never shown to guests). */
export async function setKitchenNote(staff: StaffContext, itemId: string, input: z.infer<typeof kitchenNoteInput>) {
  const item = await db.orderItem.findFirst({ where: { id: itemId, order: { hotelId: staff.hotelId } } });
  if (!item) throw notFound("Order item");
  const { count } = await db.orderItem.updateMany({
    where: { id: itemId, version: input.expectedVersion },
    data: { kitchenNote: input.kitchenNote || null, version: { increment: 1 } },
  });
  if (count === 0) throw staleVersion();
  return db.orderItem.findUniqueOrThrow({ where: { id: itemId } });
}

// ───────────────────────── Kitchen queue ─────────────────────────

const KITCHEN_ACTIVE: OrderItemStatus[] = ["queued", "accepted", "cooking", "ready", "rejected"];

const ticketInclude = {
  table: { select: { label: true, area: true } },
  acceptedBy: { select: { name: true } },
  items: { orderBy: { lineNumber: "asc" } },
} satisfies Prisma.OrderInclude;

/**
 * Open tickets for the kitchen display, oldest first. Cancelled and served items leave the
 * queue; a ticket leaves once none of its items are still in the kitchen.
 */
export async function getKitchenQueue(hotelId: string) {
  const orders = await db.order.findMany({
    where: { hotelId, items: { some: { status: { in: ["queued", "accepted", "cooking", "ready"] } } } },
    orderBy: { createdAt: "asc" },
    include: ticketInclude,
    take: 200,
  });
  return orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    table: o.table,
    guestNote: o.guestNote,
    createdAt: o.createdAt.toISOString(),
    acceptedAt: o.acceptedAt?.toISOString() ?? null,
    acceptedBy: o.acceptedBy?.name ?? null,
    items: o.items
      .filter((i) => KITCHEN_ACTIVE.includes(i.status))
      .map((i) => ({
        id: i.id,
        name: i.itemNameSnapshot,
        quantity: i.quantity,
        selectedOptions: i.selectedOptions as SelectedOptionSnapshot[],
        spiceLevel: i.spiceLevel,
        sweetnessLevel: i.sweetnessLevel,
        note: i.note,
        allergens: i.allergensSnapshot,
        kitchenNote: i.kitchenNote,
        status: i.status,
        version: i.version,
        acceptedAt: i.acceptedAt?.toISOString() ?? null,
        cookingAt: i.cookingAt?.toISOString() ?? null,
        readyAt: i.readyAt?.toISOString() ?? null,
      })),
  }));
}

export type KitchenTicket = Awaited<ReturnType<typeof getKitchenQueue>>[number];

export function serializeStaffItem(i: Prisma.OrderItemGetPayload<object>) {
  return {
    id: i.id,
    status: i.status,
    version: i.version,
    kitchenNote: i.kitchenNote,
    lineTotal: money(i.lineTotal),
  };
}
