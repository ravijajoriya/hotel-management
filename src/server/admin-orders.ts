import { z } from "zod";
import type { OrderStatus } from "@/generated/prisma/client";
import { db, Prisma } from "./db";
import { notFound } from "./errors";
import { money } from "./money";
import type { StaffContext } from "./auth/staff";
import type { SelectedOptionSnapshot } from "./menu";

/** Offset (ms) of a time zone from UTC at a given instant. */
function tzOffset(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - at.getTime();
}

/** UTC range covering one calendar day (YYYY-MM-DD) in the hotel's time zone. */
export function hotelDayRange(day: string, timeZone: string) {
  const [y, m, d] = day.split("-").map(Number);
  const localMidnight = (dd: number) => {
    const guess = Date.UTC(y, m - 1, dd);
    const first = guess - tzOffset(new Date(guess), timeZone);
    return new Date(guess - tzOffset(new Date(first), timeZone)); // second pass handles DST edges
  };
  return { start: localMidnight(d), end: localMidnight(d + 1) };
}

export function hotelToday(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export const ordersQuery = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(["submitted", "accepted", "in_preparation", "ready", "served", "cancelled", "active"]).optional(),
});

const ACTIVE: OrderStatus[] = ["submitted", "accepted", "in_preparation", "ready"];

export async function listOrders(staff: StaffContext, query: z.infer<typeof ordersQuery>) {
  const day = query.day ?? hotelToday(staff.timezone);
  const { start, end } = hotelDayRange(day, staff.timezone);
  const statusFilter: Prisma.OrderWhereInput =
    query.status === "active" ? { status: { in: ACTIVE } } : query.status ? { status: query.status } : {};
  const orders = await db.order.findMany({
    where: { hotelId: staff.hotelId, createdAt: { gte: start, lt: end }, ...statusFilter },
    orderBy: { createdAt: "desc" },
    include: { table: { select: { label: true } }, items: { orderBy: { lineNumber: "asc" } } },
    take: 500,
  });

  // Summary is for the whole day, regardless of the status filter.
  const dayOrders = query.status
    ? await db.order.findMany({ where: { hotelId: staff.hotelId, createdAt: { gte: start, lt: end } }, include: { items: { select: { status: true } } } })
    : orders;
  const billable = dayOrders.filter((o) => o.status !== "cancelled");
  const revenue = billable.reduce((s, o) => s.plus(o.total), new Prisma.Decimal(0));
  const summary = {
    orders: dayOrders.length,
    activeOrders: dayOrders.filter((o) => ACTIVE.includes(o.status)).length,
    revenue: money(revenue),
    averageOrder: money(billable.length ? revenue.dividedBy(billable.length) : new Prisma.Decimal(0)),
    cancelledItems: dayOrders.flatMap((o) => o.items).filter((i) => i.status === "cancelled").length,
  };

  return {
    day,
    currencyCode: staff.currencyCode,
    summary,
    orders: orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      tableLabel: o.table.label,
      status: o.status,
      total: money(o.total),
      currencyCode: o.currencyCode,
      createdAt: o.createdAt.toISOString(),
      itemCount: o.items.filter((i) => i.status !== "cancelled").reduce((n, i) => n + i.quantity, 0),
      cancelledCount: o.items.filter((i) => i.status === "cancelled").length,
    })),
  };
}

/** Full order history for staff: items with snapshots and every status event with its actor. */
export async function getOrderDetail(staff: StaffContext, orderId: string) {
  const o = await db.order.findFirst({
    where: { id: orderId, hotelId: staff.hotelId },
    include: {
      table: { select: { label: true } },
      acceptedBy: { select: { name: true } },
      statusEvents: { orderBy: { createdAt: "asc" }, include: { actor: { select: { name: true } } } },
      items: {
        orderBy: { lineNumber: "asc" },
        include: {
          cancelledBy: { select: { name: true } },
          statusEvents: { orderBy: { createdAt: "asc" }, include: { actor: { select: { name: true } } } },
        },
      },
    },
  });
  if (!o) throw notFound("Order");
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    tableLabel: o.table.label,
    status: o.status,
    currencyCode: o.currencyCode,
    subtotal: money(o.subtotal),
    serviceFee: money(o.serviceFee),
    tax: money(o.tax),
    total: money(o.total),
    taxRate: o.taxRate.toFixed(4),
    serviceFeeRate: o.serviceFeeRate.toFixed(4),
    pricesIncludeTax: o.pricesIncludeTax,
    guestNote: o.guestNote,
    createdAt: o.createdAt.toISOString(),
    acceptedBy: o.acceptedBy?.name ?? null,
    acceptedAt: o.acceptedAt?.toISOString() ?? null,
    events: o.statusEvents.map((e) => ({
      from: e.fromStatus,
      to: e.toStatus,
      actor: e.actor?.name ?? (e.actorType === "guest" ? "Guest" : "System"),
      note: e.note,
      at: e.createdAt.toISOString(),
    })),
    items: o.items.map((i) => ({
      id: i.id,
      name: i.itemNameSnapshot,
      quantity: i.quantity,
      unitPrice: money(i.unitPriceSnapshot),
      lineTotal: money(i.lineTotal),
      selectedOptions: i.selectedOptions as SelectedOptionSnapshot[],
      spiceLevel: i.spiceLevel,
      sweetnessLevel: i.sweetnessLevel,
      note: i.note,
      kitchenNote: i.kitchenNote,
      status: i.status,
      version: i.version,
      cancellationReason: i.cancellationReason,
      cancelledBy: i.cancelledBy?.name ?? null,
      cancelledAt: i.cancelledAt?.toISOString() ?? null,
      events: i.statusEvents.map((e) => ({
        from: e.fromStatus,
        to: e.toStatus,
        actor: e.actor?.name ?? (e.actorType === "guest" ? "Guest" : "System"),
        reason: e.reason,
        at: e.createdAt.toISOString(),
      })),
    })),
  };
}
