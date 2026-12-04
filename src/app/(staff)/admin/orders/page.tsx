"use client";

import { useCallback, useEffect, useState } from "react";
import { CancelItemModal, type CancellableItem } from "@/components/cancel-item-modal";
import { Alert, Badge, Card, EmptyState, Input, ITEM_STATUS_TONE, Modal, Select, type Tone } from "@/components/ui";
import { useStaff } from "@/components/staff-context";
import { api } from "@/lib/api";
import { formatMoney, formatTime, ITEM_STATUS_LABEL, ORDER_STATUS_LABEL } from "@/lib/format";
import { usePolling } from "@/lib/use-polling";

type OrderRow = {
  id: string;
  orderNumber: number;
  tableLabel: string;
  status: string;
  total: string;
  currencyCode: string;
  createdAt: string;
  itemCount: number;
  cancelledCount: number;
};
type OrdersResponse = {
  day: string;
  currencyCode: string;
  summary: { orders: number; activeOrders: number; revenue: string; averageOrder: string; cancelledItems: number };
  orders: OrderRow[];
};
type Event = { from: string | null; to: string; actor: string; note?: string | null; reason?: string | null; at: string };
type OrderDetail = {
  id: string;
  orderNumber: number;
  tableLabel: string;
  status: string;
  currencyCode: string;
  subtotal: string;
  serviceFee: string;
  tax: string;
  total: string;
  taxRate: string;
  pricesIncludeTax: boolean;
  guestNote: string | null;
  createdAt: string;
  acceptedBy: string | null;
  events: Event[];
  items: (CancellableItem & {
    unitPrice: string;
    lineTotal: string;
    selectedOptions: { option: string; value: string; priceDelta: string }[];
    spiceLevel: string | null;
    sweetnessLevel: string | null;
    note: string | null;
    kitchenNote: string | null;
    cancellationReason: string | null;
    cancelledBy: string | null;
    events: Event[];
  })[];
};

const ORDER_TONE: Record<string, Tone> = { submitted: "gray", accepted: "blue", in_preparation: "amber", ready: "green", served: "purple", cancelled: "red" };
const CANCELLABLE = ["queued", "accepted", "cooking", "ready", "rejected"];

export default function OrdersPage() {
  const staff = useStaff();
  const [day, setDay] = useState("");
  const [status, setStatus] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error, refresh } = usePolling((signal) => {
    const qs = new URLSearchParams();
    if (day) qs.set("day", day);
    if (status) qs.set("status", status);
    return api<OrdersResponse>(`/api/admin/orders?${qs}`, { signal });
  }, 10000);

  useEffect(() => {
    void refresh();
  }, [day, status, refresh]);

  const currency = data?.currencyCode ?? staff.currencyCode;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Orders</h1>
          <p className="text-sm text-stone-500">Times and days are in the hotel&apos;s time zone ({staff.timezone}).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="text-sm">
            <span className="sr-only">Day</span>
            <Input type="date" value={day || data?.day || ""} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="sr-only">Status</span>
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="active">Active (not yet served)</option>
              <option value="served">Served</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </label>
        </div>
      </div>

      {error && <Alert>{error.message}</Alert>}

      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Stat label="Orders" value={String(data.summary.orders)} />
          <Stat label="Still active" value={String(data.summary.activeOrders)} />
          <Stat label="Revenue" value={formatMoney(data.summary.revenue, currency)} />
          <Stat label="Average order" value={formatMoney(data.summary.averageOrder, currency)} />
          <Stat label="Cancelled items" value={String(data.summary.cancelledItems)} />
        </div>
      )}

      {!data ? (
        <p className="text-stone-500">Loading…</p>
      ) : data.orders.length === 0 ? (
        <EmptyState title="No orders for this day" />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 text-stone-500">
              <tr>
                <th className="px-4 py-3 font-medium">Order</th>
                <th className="px-4 py-3 font-medium">Time</th>
                <th className="px-4 py-3 font-medium">Table</th>
                <th className="px-4 py-3 font-medium">Items</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {data.orders.map((o) => (
                <tr key={o.id} className="cursor-pointer hover:bg-stone-50" onClick={() => setOpenId(o.id)}>
                  <td className="px-4 py-3 font-semibold">
                    <button className="hover:underline" onClick={() => setOpenId(o.id)}>
                      #{o.orderNumber}
                    </button>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{formatTime(o.createdAt, staff.timezone)}</td>
                  <td className="px-4 py-3">{o.tableLabel}</td>
                  <td className="px-4 py-3">
                    {o.itemCount}
                    {o.cancelledCount > 0 && <span className="ml-2 text-xs text-red-700">{o.cancelledCount} cancelled</span>}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums">{formatMoney(o.total, o.currencyCode)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {openId && <OrderDetailModal id={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </Card>
  );
}

function OrderDetailModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const staff = useStaff();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<CancellableItem | null>(null);

  const load = useCallback(async () => {
    try {
      setOrder((await api<{ order: OrderDetail }>(`/api/admin/orders/${id}`)).order);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the order when the dialog opens
    void load();
  }, [load]);

  if (cancelling) {
    return (
      <CancelItemModal
        item={cancelling}
        onClose={() => setCancelling(null)}
        onDone={async () => {
          setCancelling(null);
          await load();
          onChanged();
        }}
      />
    );
  }

  return (
    <Modal title={order ? `Order #${order.orderNumber} · Table ${order.tableLabel}` : "Order"} onClose={onClose}>
      {error && <Alert>{error}</Alert>}
      {!order ? (
        <p className="text-stone-500">Loading…</p>
      ) : (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={ORDER_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>
            <span className="text-stone-500">
              Placed {formatTime(order.createdAt, staff.timezone)}
              {order.acceptedBy && ` · accepted by ${order.acceptedBy}`}
            </span>
          </div>
          {order.guestNote && <p className="italic text-stone-600">“{order.guestNote}”</p>}

          <ul className="divide-y divide-stone-100">
            {order.items.map((i) => (
              <li key={i.id} className="py-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className={i.status === "cancelled" ? "font-medium text-stone-400 line-through" : "font-medium"}>
                      {i.quantity} × {i.name} <span className="font-normal text-stone-500">@ {formatMoney(i.unitPrice, order.currencyCode)}</span>
                    </p>
                    {i.selectedOptions.length > 0 && <p className="text-stone-500">{i.selectedOptions.map((s) => `${s.option}: ${s.value}`).join(" · ")}</p>}
                    {(i.spiceLevel || i.sweetnessLevel) && <p className="text-stone-500">{[i.spiceLevel, i.sweetnessLevel].filter(Boolean).join(" · ")}</p>}
                    {i.note && <p className="italic text-stone-500">“{i.note}”</p>}
                    {i.kitchenNote && <p className="text-stone-500">Kitchen: {i.kitchenNote}</p>}
                    {i.status === "cancelled" && (
                      <p className="text-red-700">
                        Cancelled by {i.cancelledBy ?? "staff"}: {i.cancellationReason}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Badge tone={ITEM_STATUS_TONE[i.status]}>{ITEM_STATUS_LABEL[i.status]}</Badge>
                    <span className="tabular-nums">{formatMoney(i.lineTotal, order.currencyCode)}</span>
                    {CANCELLABLE.includes(i.status) && (
                      <button className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50" onClick={() => setCancelling(i)}>
                        Cancel item
                      </button>
                    )}
                  </div>
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-stone-500">History ({i.events.length})</summary>
                  <ol className="mt-1 space-y-0.5 border-l-2 border-stone-200 pl-3 text-xs text-stone-600">
                    {i.events.map((e, idx) => (
                      <li key={idx}>
                        {formatTime(e.at, staff.timezone)} · {ITEM_STATUS_LABEL[e.to] ?? e.to} · {e.actor}
                        {e.reason && ` · “${e.reason}”`}
                      </li>
                    ))}
                  </ol>
                </details>
              </li>
            ))}
          </ul>

          <dl className="space-y-1 rounded-xl bg-stone-50 p-3">
            <Row label="Subtotal" value={formatMoney(order.subtotal, order.currencyCode)} />
            {Number(order.serviceFee) > 0 && <Row label="Service charge" value={formatMoney(order.serviceFee, order.currencyCode)} />}
            <Row
              label={`${order.pricesIncludeTax ? "Includes tax" : "Tax"} (${+(Number(order.taxRate) * 100).toFixed(2)}%)`}
              value={formatMoney(order.tax, order.currencyCode)}
            />
            <Row label="Total" value={formatMoney(order.total, order.currencyCode)} strong />
          </dl>

          <details>
            <summary className="cursor-pointer font-medium text-stone-600">Order status history</summary>
            <ol className="mt-2 space-y-0.5 border-l-2 border-stone-200 pl-3 text-xs text-stone-600">
              {order.events.map((e, idx) => (
                <li key={idx}>
                  {formatTime(e.at, staff.timezone)} · {ORDER_STATUS_LABEL[e.to] ?? e.to} · {e.actor}
                  {e.note && ` · ${e.note}`}
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
    </Modal>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "border-t border-stone-200 pt-2 font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
