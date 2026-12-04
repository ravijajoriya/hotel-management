import { z } from "zod";
import { db, Prisma, type Tx } from "./db";
import { conflict, notFound } from "./errors";
import { computeTotals, lineTotal, money } from "./money";
import { priceSelection, type LineProblem, type SelectedOptionSnapshot } from "./menu";
import type { GuestContext } from "./guest";

export const LIMITS = { maxLines: 30, maxQuantity: 20, itemNote: 200, guestNote: 300 } as const;

const cartLine = z.object({
  menuItemId: z.string().uuid(),
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(LIMITS.maxQuantity, `At most ${LIMITS.maxQuantity} of one item`),
  optionValueIds: z.array(z.string().uuid()).max(30).default([]),
  spiceLevel: z.string().max(30).nullish(),
  sweetnessLevel: z.string().max(30).nullish(),
  note: z.string().trim().max(LIMITS.itemNote, `Notes are limited to ${LIMITS.itemNote} characters`).nullish(),
});

export const quoteInput = z.object({
  lines: z.array(cartLine).min(1, "Your order is empty").max(LIMITS.maxLines, `At most ${LIMITS.maxLines} lines per order`),
});

export const placeOrderInput = quoteInput.extend({
  idempotencyKey: z.string().min(8).max(100),
  guestNote: z.string().trim().max(LIMITS.guestNote, `The order note is limited to ${LIMITS.guestNote} characters`).nullish(),
  /** Total the guest saw on the review screen; a mismatch means prices changed since. */
  expectedTotal: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
});

export type CartLine = z.infer<typeof cartLine>;

type PricedLine = {
  index: number;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  selectedOptions: SelectedOptionSnapshot[];
  allergens: string[];
  spiceLevel: string | null;
  sweetnessLevel: string | null;
  note: string | null;
  problems: LineProblem[];
};

/**
 * Re-price a cart against the live menu of the guest's hotel. Every price comes from the
 * database; nothing the client sends about money is trusted.
 */
async function priceCart(client: Tx | typeof db, hotelId: string, lines: CartLine[]) {
  const ids = [...new Set(lines.map((l) => l.menuItemId))];
  const [hotel, items] = await Promise.all([
    client.hotel.findUniqueOrThrow({ where: { id: hotelId } }),
    client.menuItem.findMany({
      where: { id: { in: ids }, hotelId }, // hotel scope: items from another hotel are simply "not found"
      include: { category: true, options: { include: { values: true } } },
    }),
  ]);
  const byId = new Map(items.map((i) => [i.id, i]));

  const priced: PricedLine[] = lines.map((line, index) => {
    const item = byId.get(line.menuItemId);
    if (!item) {
      return {
        index,
        menuItemId: line.menuItemId,
        name: "Unknown item",
        quantity: line.quantity,
        unitPrice: new Prisma.Decimal(0),
        lineTotal: new Prisma.Decimal(0),
        selectedOptions: [],
        allergens: [],
        spiceLevel: null,
        sweetnessLevel: null,
        note: null,
        problems: [{ code: "ITEM_REMOVED", message: "An item in your order is no longer on the menu" }],
      };
    }
    const r = priceSelection(item, line);
    return {
      index,
      menuItemId: item.id,
      name: item.name,
      quantity: line.quantity,
      unitPrice: r.unitPrice,
      lineTotal: lineTotal(r.unitPrice, line.quantity),
      selectedOptions: r.snapshot,
      allergens: item.allergens,
      spiceLevel: r.spiceLevel,
      sweetnessLevel: r.sweetnessLevel,
      note: line.note?.trim() || null,
      problems: r.problems,
    };
  });

  const totals = computeTotals(
    priced.filter((l) => l.problems.length === 0).map((l) => l.lineTotal),
    hotel,
  );
  return { hotel, priced, totals, valid: priced.every((l) => l.problems.length === 0) };
}

function serializeQuote(q: Awaited<ReturnType<typeof priceCart>>) {
  return {
    currencyCode: q.hotel.currencyCode,
    valid: q.valid,
    pricesIncludeTax: q.hotel.pricesIncludeTax,
    lines: q.priced.map((l) => ({
      index: l.index,
      menuItemId: l.menuItemId,
      name: l.name,
      quantity: l.quantity,
      unitPrice: money(l.unitPrice),
      lineTotal: money(l.lineTotal),
      selectedOptions: l.selectedOptions,
      spiceLevel: l.spiceLevel,
      sweetnessLevel: l.sweetnessLevel,
      note: l.note,
      problems: l.problems,
    })),
    subtotal: money(q.totals.subtotal),
    serviceFee: money(q.totals.serviceFee),
    tax: money(q.totals.tax),
    total: money(q.totals.total),
  };
}

export type Quote = ReturnType<typeof serializeQuote>;

/** Cart review: current prices, availability and totals, with every problem listed. */
export async function quoteCart(guest: GuestContext, input: z.infer<typeof quoteInput>) {
  return serializeQuote(await priceCart(db, guest.hotelId, input.lines));
}

const orderInclude = { items: { orderBy: { lineNumber: "asc" } }, table: true } satisfies Prisma.OrderInclude;
type OrderWithItems = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/**
 * Place an order atomically: availability is re-checked and prices snapshotted inside the
 * transaction. The same idempotency key within a session always returns the original order.
 */
export async function placeOrder(guest: GuestContext, input: z.infer<typeof placeOrderInput>) {
  const existing = await findByIdempotencyKey(guest.sessionId, input.idempotencyKey);
  if (existing) return { order: serializeOrderForGuest(existing), replayed: true };

  try {
    const order = await db.$transaction(async (tx) => {
      const quote = await priceCart(tx, guest.hotelId, input.lines);
      if (!quote.valid) {
        throw conflict("CART_INVALID", "Some items in your order need attention", serializeQuote(quote));
      }
      if (input.expectedTotal && !quote.totals.total.equals(input.expectedTotal)) {
        throw conflict("PRICE_CHANGED", "Prices have changed since you reviewed your order", serializeQuote(quote));
      }
      // Row-locks the hotel until commit, so order numbers are unique and gap-free per hotel.
      const { orderCounter } = await tx.hotel.update({
        where: { id: guest.hotelId },
        data: { orderCounter: { increment: 1 } },
        select: { orderCounter: true },
      });
      const created = await tx.order.create({
        data: {
          hotelId: guest.hotelId,
          tableId: guest.tableId,
          sessionId: guest.sessionId,
          orderNumber: orderCounter,
          status: "submitted",
          currencyCode: quote.hotel.currencyCode,
          ...quote.totals,
          taxRate: quote.hotel.taxRate,
          serviceFeeRate: quote.hotel.serviceFeeRate,
          pricesIncludeTax: quote.hotel.pricesIncludeTax,
          guestNote: input.guestNote?.trim() || null,
          idempotencyKey: input.idempotencyKey,
          items: {
            create: quote.priced.map((l) => ({
              lineNumber: l.index + 1,
              menuItemId: l.menuItemId,
              itemNameSnapshot: l.name,
              unitPriceSnapshot: l.unitPrice,
              quantity: l.quantity,
              lineTotal: l.lineTotal,
              selectedOptions: l.selectedOptions,
              allergensSnapshot: l.allergens,
              spiceLevel: l.spiceLevel,
              sweetnessLevel: l.sweetnessLevel,
              note: l.note,
              status: "queued",
            })),
          },
        },
        include: orderInclude,
      });
      await tx.orderStatusEvent.create({
        data: { orderId: created.id, fromStatus: null, toStatus: "submitted", actorType: "guest" },
      });
      await tx.orderItemStatusEvent.createMany({
        data: created.items.map((i) => ({ orderItemId: i.id, fromStatus: null, toStatus: "queued" as const, actorType: "guest" as const })),
      });
      return created;
    });
    return { order: serializeOrderForGuest(order), replayed: false };
  } catch (err) {
    // A concurrent retry with the same key won the race: return its order.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const winner = await findByIdempotencyKey(guest.sessionId, input.idempotencyKey);
      if (winner) return { order: serializeOrderForGuest(winner), replayed: true };
    }
    throw err;
  }
}

function findByIdempotencyKey(sessionId: string, idempotencyKey: string) {
  return db.order.findUnique({
    where: { sessionId_idempotencyKey: { sessionId, idempotencyKey } },
    include: orderInclude,
  });
}

/** Orders in the guest's table session (shared by everyone at the table), newest first. */
export async function listSessionOrders(guest: GuestContext) {
  const orders = await db.order.findMany({
    where: { sessionId: guest.sessionId, hotelId: guest.hotelId },
    orderBy: { createdAt: "desc" },
    include: orderInclude,
  });
  return orders.map(serializeOrderForGuest);
}

export async function getSessionOrder(guest: GuestContext, orderId: string) {
  const order = await db.order.findFirst({
    where: { id: orderId, sessionId: guest.sessionId, hotelId: guest.hotelId },
    include: orderInclude,
  });
  if (!order) throw notFound("Order");
  return serializeOrderForGuest(order);
}

/** Guest view of an order: snapshots and statuses only, never staff identities or internal notes. */
export function serializeOrderForGuest(o: OrderWithItems) {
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
    pricesIncludeTax: o.pricesIncludeTax,
    guestNote: o.guestNote,
    createdAt: o.createdAt.toISOString(),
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
      status: i.status,
      cancellationReason: i.status === "cancelled" ? i.cancellationReason : null,
    })),
  };
}

export type GuestOrder = ReturnType<typeof serializeOrderForGuest>;
