"use client";

import { Alert, Badge, Card, EmptyState, ITEM_STATUS_TONE, type Tone } from "@/components/ui";
import { formatMoney, formatTime, ITEM_STATUS_LABEL, ORDER_STATUS_LABEL } from "@/lib/format";
import type { GuestOrder } from "./types";

const ORDER_TONE: Record<string, Tone> = {
  submitted: "gray",
  accepted: "blue",
  in_preparation: "amber",
  ready: "green",
  served: "purple",
  cancelled: "red",
};

export function OrdersView({
  orders,
  error,
  timezone,
  justPlaced,
}: {
  orders: GuestOrder[] | null;
  error: Error | null;
  timezone: string;
  justPlaced: number | null;
}) {
  return (
    <div className="space-y-4">
      {justPlaced !== null && (
        <Alert tone="green">
          Order <strong>#{justPlaced}</strong> has been sent to the kitchen. You can follow its progress here.
        </Alert>
      )}
      {error && orders && <Alert tone="amber">Can&apos;t refresh right now. Showing the last update.</Alert>}
      {!orders ? (
        error ? <Alert>{error.message}</Alert> : <p className="text-stone-500">Loading your orders…</p>
      ) : orders.length === 0 ? (
        <EmptyState title="No orders yet">Orders placed from this table appear here.</EmptyState>
      ) : (
        orders.map((o) => (
          <Card key={o.id} className="p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold">Order #{o.orderNumber}</h3>
                <p className="text-sm text-stone-500">Placed {formatTime(o.createdAt, timezone)}</p>
              </div>
              <Badge tone={ORDER_TONE[o.status] ?? "gray"} className="text-sm">
                {ORDER_STATUS_LABEL[o.status] ?? o.status}
              </Badge>
            </div>
            <ul className="mt-3 divide-y divide-stone-100">
              {o.items.map((i) => {
                const details = [...i.selectedOptions.map((s) => s.value), i.spiceLevel, i.sweetnessLevel].filter(Boolean).join(" · ");
                const cancelled = i.status === "cancelled";
                return (
                  <li key={i.id} className="flex items-start justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className={cancelled ? "text-stone-400 line-through" : "font-medium"}>
                        {i.quantity} × {i.name}
                      </p>
                      {details && <p className="text-sm text-stone-500">{details}</p>}
                      {i.note && <p className="text-sm italic text-stone-500">“{i.note}”</p>}
                      {cancelled && i.cancellationReason && (
                        <p className="text-sm text-red-700">Cancelled by staff: {i.cancellationReason}</p>
                      )}
                      {i.status === "rejected" && (
                        <p className="text-sm text-red-700">The kitchen can&apos;t make this right now. A waiter will check with you.</p>
                      )}
                    </div>
                    <Badge tone={ITEM_STATUS_TONE[i.status] ?? "gray"}>{ITEM_STATUS_LABEL[i.status] ?? i.status}</Badge>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 flex justify-between border-t border-stone-200 pt-2 font-semibold">
              <span>Total{Number(o.tax) > 0 && !o.pricesIncludeTax ? " (incl. tax)" : ""}</span>
              <span className="tabular-nums">{formatMoney(o.total, o.currencyCode)}</span>
            </div>
          </Card>
        ))
      )}
      <p className="text-center text-sm text-stone-500">To change or cancel an item, use the Help tab or ask a waiter.</p>
    </div>
  );
}
