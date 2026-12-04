import { z } from "zod";
import type { ServiceRequestStatus } from "@/generated/prisma/client";
import { db, Prisma } from "./db";
import { badRequest, conflict, notFound, staleVersion } from "./errors";
import { money } from "./money";
import type { GuestContext } from "./guest";
import type { StaffContext } from "./auth/staff";
import type { SelectedOptionSnapshot } from "./menu";

export const OPEN_STATUSES: ServiceRequestStatus[] = ["open", "acknowledged", "in_progress"];

// ───────────────────────── Guest side ─────────────────────────

export const createRequestInput = z
  .object({
    type: z.enum(["waiter", "cleaning", "water", "cutlery", "bill", "cancel_item", "other"]),
    message: z.string().trim().max(300, "Messages are limited to 300 characters").nullish(),
    orderItemId: z.string().uuid().nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.type === "cancel_item" && !v.orderItemId) ctx.addIssue({ code: "custom", message: "Choose the item you'd like to cancel" });
    if (v.type === "other" && !v.message) ctx.addIssue({ code: "custom", message: "Please tell us what you need" });
  });

/**
 * Guest asks for help. Rapid repeated taps are de-duplicated: while a request of the same
 * type (and same item, for cancellations) is still unresolved, it is returned instead of a new one.
 */
export async function createServiceRequest(guest: GuestContext, input: z.infer<typeof createRequestInput>) {
  let orderId: string | null = null;
  let orderItemId: string | null = null;
  if (input.type === "cancel_item") {
    const item = await db.orderItem.findFirst({
      where: { id: input.orderItemId!, order: { sessionId: guest.sessionId, hotelId: guest.hotelId } },
    });
    if (!item) throw notFound("Order item");
    if (item.status === "served" || item.status === "cancelled") {
      throw conflict("NOT_CANCELLABLE", item.status === "served" ? "This item has already been served" : "This item is already cancelled");
    }
    orderId = item.orderId;
    orderItemId = item.id;
  }

  return db.$transaction(async (tx) => {
    // Serialize per session so two quick taps can't both pass the duplicate check.
    await tx.$queryRaw`SELECT id FROM table_sessions WHERE id = ${guest.sessionId}::uuid FOR UPDATE`;
    if (input.type !== "other") {
      const existing = await tx.serviceRequest.findFirst({
        where: { sessionId: guest.sessionId, type: input.type, orderItemId, status: { in: OPEN_STATUSES } },
      });
      if (existing) return { request: serializeForGuest(existing), deduplicated: true };
    }
    const request = await tx.serviceRequest.create({
      data: {
        hotelId: guest.hotelId,
        tableId: guest.tableId,
        sessionId: guest.sessionId,
        type: input.type,
        message: input.message || null,
        orderId,
        orderItemId,
      },
    });
    await tx.serviceRequestEvent.create({
      data: { requestId: request.id, actorType: "guest", fromStatus: null, toStatus: "open" },
    });
    return { request: serializeForGuest(request), deduplicated: false };
  });
}

/** Requests from this table session, newest first (no staff identities). */
export async function listGuestRequests(guest: GuestContext) {
  const requests = await db.serviceRequest.findMany({
    where: { sessionId: guest.sessionId, hotelId: guest.hotelId },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return requests.map(serializeForGuest);
}

function serializeForGuest(r: Prisma.ServiceRequestGetPayload<object>) {
  return {
    id: r.id,
    type: r.type,
    message: r.message,
    orderItemId: r.orderItemId,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  };
}

// ───────────────────────── Staff side ─────────────────────────

const ACTIONS = {
  acknowledge: { from: ["open"], to: "acknowledged" },
  start: { from: ["open", "acknowledged"], to: "in_progress" },
  resolve: { from: ["open", "acknowledged", "in_progress"], to: "resolved" },
  dismiss: { from: ["open", "acknowledged", "in_progress"], to: "dismissed" },
} as const satisfies Record<string, { from: ServiceRequestStatus[]; to: ServiceRequestStatus }>;

export const requestActionInput = z.object({
  action: z.enum(["acknowledge", "start", "resolve", "dismiss"]),
  expectedVersion: z.number().int().min(0),
  note: z.string().trim().max(300).optional(),
});

/** open → acknowledged → (in_progress) → resolved | dismissed, with staff identity, time and an event. */
export async function actOnRequest(staff: StaffContext, requestId: string, input: z.infer<typeof requestActionInput>) {
  return db.$transaction(async (tx) => {
    const request = await tx.serviceRequest.findFirst({ where: { id: requestId, hotelId: staff.hotelId } });
    if (!request) throw notFound("Request");
    const action = ACTIONS[input.action];
    if (!(action.from as readonly ServiceRequestStatus[]).includes(request.status)) {
      throw conflict("ILLEGAL_TRANSITION", `A request that is ${request.status.replace("_", " ")} cannot be ${input.action}d`);
    }
    if (input.action === "dismiss" && !input.note) throw badRequest("Please say why the request is being dismissed");
    const now = new Date();
    const { count } = await tx.serviceRequest.updateMany({
      where: { id: request.id, version: input.expectedVersion },
      data: {
        status: action.to,
        version: { increment: 1 },
        // Whoever picks it up owns it; resolving an unassigned request assigns it too.
        ...(request.assignedToId ? {} : { assignedToId: staff.userId }),
        ...(request.acknowledgedAt ? {} : { acknowledgedAt: now }),
        ...((action.to === "resolved" || action.to === "dismissed") && { resolvedAt: now }),
      },
    });
    if (count === 0) throw staleVersion();
    await tx.serviceRequestEvent.create({
      data: {
        requestId: request.id,
        actorType: "staff",
        actorUserId: staff.userId,
        fromStatus: request.status,
        toStatus: action.to,
        note: input.note ?? null,
      },
    });
    return tx.serviceRequest.findUniqueOrThrow({ where: { id: request.id } });
  });
}

const staffRequestInclude = {
  table: { select: { id: true, label: true, area: true } },
  assignedTo: { select: { id: true, name: true } },
  order: { select: { orderNumber: true } },
  orderItem: { select: { id: true, itemNameSnapshot: true, quantity: true, status: true, version: true } },
  events: { orderBy: { createdAt: "desc" }, take: 1, select: { note: true } },
} satisfies Prisma.ServiceRequestInclude;

function serializeForStaff(r: Prisma.ServiceRequestGetPayload<{ include: typeof staffRequestInclude }>, me: string) {
  return {
    id: r.id,
    type: r.type,
    message: r.message,
    status: r.status,
    version: r.version,
    table: r.table,
    orderNumber: r.order?.orderNumber ?? null,
    orderItem: r.orderItem
      ? { id: r.orderItem.id, name: r.orderItem.itemNameSnapshot, quantity: r.orderItem.quantity, status: r.orderItem.status, version: r.orderItem.version }
      : null,
    assignedTo: r.assignedTo?.name ?? null,
    assignedToMe: r.assignedTo?.id === me,
    lastNote: r.events[0]?.note ?? null,
    createdAt: r.createdAt.toISOString(),
    acknowledgedAt: r.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  };
}

export async function listStaffRequests(staff: StaffContext, scope: "open" | "recent") {
  const requests = await db.serviceRequest.findMany({
    where:
      scope === "open"
        ? { hotelId: staff.hotelId, status: { in: OPEN_STATUSES } }
        : { hotelId: staff.hotelId, status: { in: ["resolved", "dismissed"] }, resolvedAt: { gte: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
    orderBy: scope === "open" ? { createdAt: "asc" } : { resolvedAt: "desc" },
    include: staffRequestInclude,
    take: scope === "open" ? 200 : 30,
  });
  return requests.map((r) => serializeForStaff(r, staff.userId));
}

/**
 * Everything the floor screen needs in one poll: unresolved requests (oldest first, never
 * dropped until handled), recently closed requests, and every seated table's orders.
 */
export async function getFloorSnapshot(staff: StaffContext) {
  const [open, recent, tables] = await Promise.all([
    listStaffRequests(staff, "open"),
    listStaffRequests(staff, "recent"),
    db.diningTable.findMany({
      where: { hotelId: staff.hotelId, isActive: true },
      orderBy: [{ area: "asc" }, { label: "asc" }],
      include: {
        sessions: {
          where: { closedAt: null },
          take: 1,
          include: {
            orders: {
              orderBy: { createdAt: "asc" },
              include: { items: { orderBy: { lineNumber: "asc" } } },
            },
          },
        },
      },
    }),
  ]);

  return {
    serverTime: new Date().toISOString(),
    requests: open,
    recentRequests: recent,
    tables: tables.map((t) => {
      const session = t.sessions[0] ?? null;
      const orders = session?.orders ?? [];
      return {
        id: t.id,
        label: t.label,
        area: t.area,
        session: session ? { id: session.id, openedAt: session.openedAt.toISOString() } : null,
        openRequests: open.filter((r) => r.table.id === t.id).length,
        billTotal: money(orders.reduce((sum, o) => sum.plus(o.total), new Prisma.Decimal(0))),
        currencyCode: orders[0]?.currencyCode ?? null,
        orders: orders.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          status: o.status,
          total: money(o.total),
          createdAt: o.createdAt.toISOString(),
          guestNote: o.guestNote,
          items: o.items.map((i) => ({
            id: i.id,
            name: i.itemNameSnapshot,
            quantity: i.quantity,
            selectedOptions: i.selectedOptions as SelectedOptionSnapshot[],
            spiceLevel: i.spiceLevel,
            sweetnessLevel: i.sweetnessLevel,
            note: i.note,
            status: i.status,
            version: i.version,
            lineTotal: money(i.lineTotal),
            cancellationReason: i.cancellationReason,
          })),
        })),
      };
    }),
  };
}
