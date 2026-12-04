"use client";

import { useCallback, useEffect, useId, useState, type ComponentType } from "react";
import { CancelItemModal, type CancellableItem } from "@/components/cancel-item-modal";
import { BoltIcon, CalendarIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, CoinsIcon, FilterIcon, OrdersIcon, SearchIcon, TableIcon, TagIcon, XCircleIcon } from "@/components/icons";
import { Alert, Badge, Button, ITEM_STATUS_TONE, Modal, type Tone } from "@/components/ui";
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

/** Status filter values understood by GET /api/admin/orders ("" = all). */
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "active", label: "Active (not yet served)" },
  { value: "submitted", label: "Submitted" },
  { value: "accepted", label: "Accepted" },
  { value: "in_preparation", label: "Preparing" },
  { value: "ready", label: "Ready" },
  { value: "served", label: "Served" },
  { value: "cancelled", label: "Cancelled" },
];
const QUICK_FILTERS = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "served", label: "Served" },
  { value: "cancelled", label: "Cancelled" },
];

const PILL: Record<Tone, string> = {
  gray: "bg-stone-200/70 text-stone-800",
  blue: "bg-sky-100 text-sky-800",
  amber: "bg-amber-100 text-amber-900",
  green: "bg-emerald-100 text-emerald-800",
  purple: "bg-violet-100 text-violet-800",
  red: "bg-red-100 text-red-800",
};

function StatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-3.5 py-1 text-[15px] font-medium ${PILL[ORDER_TONE[status] ?? "gray"]}`}>
      {ORDER_STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** Match an order against the search box: order number ("#3" or "3"), table label or status. */
function matches(o: OrderRow, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [`#${o.orderNumber}`, o.tableLabel, ORDER_STATUS_LABEL[o.status] ?? o.status].join(" ").toLowerCase().includes(q);
}

export default function OrdersPage() {
  const staff = useStaff();
  const [day, setDay] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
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
  const visible = data?.orders.filter((o) => matches(o, search)) ?? [];
  const s = data?.summary;
  const metrics = [
    { label: "Orders", value: s ? String(s.orders) : null, icon: OrdersIcon, tone: "primary" as const },
    { label: "Still active", value: s ? String(s.activeOrders) : null, icon: BoltIcon, tone: "amber" as const },
    { label: "Revenue", value: s ? formatMoney(s.revenue, currency) : null, icon: CoinsIcon, tone: "teal" as const },
    { label: "Average order", value: s ? formatMoney(s.averageOrder, currency) : null, icon: TagIcon, tone: "orange" as const },
    { label: "Cancelled items", value: s ? String(s.cancelledItems) : null, icon: XCircleIcon, tone: "red" as const },
  ];

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-semibold tracking-tight text-ink lg:text-5xl">Orders</h1>
          <p className="mt-2 text-stone-600 lg:text-[17px]">Times and days are in the hotel&apos;s time zone ({staff.timezone}).</p>
        </div>
        <div className="grid w-full grid-cols-1 gap-3 sm:flex sm:w-auto">
          <DayPicker value={day || data?.day || ""} onChange={setDay} />
          <StatusSelect value={status} onChange={setStatus} />
        </div>
      </div>

      {error && <Alert>{error.message}</Alert>}

      <section aria-label="Day summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-4 xl:grid-cols-5">
        {metrics.map((m) => (
          <Metric key={m.label} {...m} />
        ))}
      </section>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <label className="relative block w-full lg:max-w-[476px]">
          <span className="sr-only">Search orders by number, table or status</span>
          <SearchIcon size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-stone-700" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search orders…"
            className="h-12 w-full rounded-xl border border-stone-300 bg-white/70 pl-12 pr-4 text-base outline-none placeholder:text-stone-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </label>
        <span className="hidden h-9 w-px bg-stone-400 lg:block" aria-hidden="true" />
        <div role="group" aria-label="Quick status filter" className="flex flex-wrap gap-2.5">
          {QUICK_FILTERS.map((f) => {
            const active = status === f.value;
            return (
              <button
                key={f.label}
                type="button"
                aria-pressed={active}
                onClick={() => setStatus(f.value)}
                className={`h-11 rounded-full border px-5 text-[17px] transition-colors sm:px-6 ${
                  active ? "border-forest-800 bg-forest-800 font-medium text-white shadow-sm" : "border-stone-300 bg-white/50 text-stone-700 hover:bg-white"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {data ? `Showing ${visible.length} of ${data.orders.length} orders` : ""}
      </p>

      {!data ? (
        <div className="rounded-2xl border border-sand bg-white/60 px-6 py-12 text-center text-stone-500">Loading orders…</div>
      ) : data.orders.length === 0 ? (
        <Empty title={status ? "No orders with this status on this day" : "No orders for this day"} />
      ) : visible.length === 0 ? (
        <Empty title={`No orders match “${search.trim()}”`}>
          <Button variant="secondary" size="sm" onClick={() => setSearch("")}>
            Clear search
          </Button>
        </Empty>
      ) : (
        <>
          <OrdersTable orders={visible} timezone={staff.timezone} onOpen={setOpenId} />
          <OrderCards orders={visible} timezone={staff.timezone} onOpen={setOpenId} />
        </>
      )}

      {openId && <OrderDetailModal id={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </div>
  );
}

const control =
  "h-12 w-full appearance-none rounded-xl border border-stone-300 bg-white/80 pl-12 pr-11 text-[17px] text-ink shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function DayPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative block sm:w-[230px]">
      <span className="sr-only">Day</span>
      <CalendarIcon size={20} className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-forest-900" />
      <input type="date" required value={value} onChange={(e) => onChange(e.target.value)} className={`date-input ${control} tabular-nums`} />
      <ChevronDownIcon size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-forest-900" />
    </label>
  );
}

function StatusSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative block sm:w-[256px]">
      <span className="sr-only">Status</span>
      <FilterIcon size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-forest-900" />
      <select value={value} onChange={(e) => onChange(e.target.value)} className={control}>
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDownIcon size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-forest-900" />
    </label>
  );
}

const METRIC_TONES = {
  primary: { card: "border-brand-500/45 bg-brand-50/70", tile: "bg-brand-100 text-brand-700" },
  amber: { card: "border-sand bg-white/80", tile: "bg-amber-50 text-amber-600" },
  teal: { card: "border-sand bg-white/80", tile: "bg-brand-50 text-brand-700" },
  orange: { card: "border-sand bg-white/80", tile: "bg-orange-50 text-orange-600" },
  red: { card: "border-red-100 bg-red-50/40", tile: "bg-red-50 text-red-600" },
};

/**
 * One summary figure: icon + label on the first line, the value on its own line below, using the
 * card's full width. Values never wrap or get cut off: the card is a size container and the font
 * size is the available width divided by the number of characters (capped at the design size),
 * so "₹1,197.00" and "₹12,34,567.00" both fit on one line.
 */
function Metric({ label, value, icon: Icon, tone }: { label: string; value: string | null; icon: ComponentType<{ size?: number }>; tone: keyof typeof METRIC_TONES }) {
  const id = useId();
  const t = METRIC_TONES[tone];
  const chars = Math.max(value?.length ?? 1, 4);
  return (
    <div className={`@container rounded-2xl border px-4 py-3 shadow-[0_1px_3px_rgba(22,33,43,0.06)] lg:px-4.5 lg:py-3.5 ${t.card}`}>
      <div className="flex min-h-9 items-center gap-2.5">
        <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-lg ${t.tile}`}>
          <Icon size={20} />
        </span>
        <p id={id} className="min-w-0 text-[13px] font-medium uppercase leading-snug tracking-wide text-stone-600">
          {label}
        </p>
      </div>
      <p
        aria-labelledby={id}
        className="mt-2 whitespace-nowrap font-display font-bold leading-tight tabular-nums text-ink"
        // ~0.62em per character covers digits, "₹" and separators in the serif stack, with margin.
        style={{ fontSize: `clamp(0.875rem, calc(100cqi / ${(chars * 0.62).toFixed(2)}), 1.375rem)` }}
      >
        {value ?? <span className="text-stone-300">—</span>}
      </p>
    </div>
  );
}

function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 px-6 py-12 text-center">
      <p className="font-medium text-stone-700">{title}</p>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}

function CancelledNote({ count }: { count: number }) {
  return count > 0 ? <span className="text-red-700">{count} cancelled</span> : null;
}

/** Desktop / tablet: a scannable table. The order number button is the keyboard target; the whole row is clickable. */
function OrdersTable({ orders, timezone, onOpen }: { orders: OrderRow[]; timezone: string; onOpen: (id: string) => void }) {
  return (
    <div className="hidden overflow-hidden rounded-2xl border border-sand bg-white/70 shadow-[0_1px_3px_rgba(22,33,43,0.05)] md:block">
      <table className="w-full table-fixed text-left">
        <colgroup>
          <col className="w-[12%]" />
          <col className="w-[18%]" />
          <col className="w-[13%]" />
          <col className="w-[19%]" />
          <col className="w-[18%]" />
          <col className="w-[14%]" />
          <col className="w-[6%]" />
        </colgroup>
        <caption className="sr-only">Orders for the selected day. Select an order to see its items and history.</caption>
        <thead className="bg-cream-dark text-[13px] font-semibold uppercase tracking-[0.08em] text-stone-600">
          <tr>
            <th scope="col" className="py-4 pl-6 pr-3">Order</th>
            <th scope="col" className="px-3 py-4">Time</th>
            <th scope="col" className="px-3 py-4">Table</th>
            <th scope="col" className="px-3 py-4">Items</th>
            <th scope="col" className="px-3 py-4">Status</th>
            <th scope="col" className="px-3 py-4 text-right">Total</th>
            <th scope="col" className="py-4 pr-5">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sand/80 text-[17px]">
          {orders.map((o) => (
            <tr key={o.id} onClick={() => onOpen(o.id)} className="cursor-pointer transition-colors hover:bg-cream">
              <td className="py-4 pl-6 pr-3">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(o.id);
                  }}
                  aria-label={`Open order #${o.orderNumber}, table ${o.tableLabel}`}
                  className="rounded font-bold text-ink hover:underline"
                >
                  #{o.orderNumber}
                </button>
              </td>
              <td className="px-3 py-4">
                <span className="inline-flex items-center gap-2.5 tabular-nums">
                  <ClockIcon size={20} className="text-stone-700" />
                  {formatTime(o.createdAt, timezone)}
                </span>
              </td>
              <td className="px-3 py-4">
                <span className="inline-flex items-center gap-2.5">
                  <TableIcon size={20} className="text-stone-700" />
                  {o.tableLabel}
                </span>
              </td>
              <td className="px-3 py-4">
                <span className="inline-flex items-center gap-3 tabular-nums">
                  {o.itemCount}
                  <CancelledNote count={o.cancelledCount} />
                </span>
              </td>
              <td className="px-3 py-4">
                <StatusPill status={o.status} />
              </td>
              <td className="px-3 py-4 text-right font-medium tabular-nums">{formatMoney(o.total, o.currencyCode)}</td>
              <td className="py-4 pr-5 text-right text-stone-600">
                <ChevronRightIcon size={18} className="ml-auto" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones: one card per order, the whole card is a button. */
function OrderCards({ orders, timezone, onOpen }: { orders: OrderRow[]; timezone: string; onOpen: (id: string) => void }) {
  return (
    <ul className="space-y-3 md:hidden" aria-label="Orders">
      {orders.map((o) => (
        <li key={o.id}>
          <button
            type="button"
            onClick={() => onOpen(o.id)}
            className="w-full rounded-2xl border border-sand bg-white/80 p-4 text-left shadow-[0_1px_3px_rgba(22,33,43,0.05)] hover:bg-white"
          >
            <span className="flex items-center justify-between gap-3">
              <span className="text-lg font-bold text-ink">#{o.orderNumber}</span>
              <StatusPill status={o.status} />
            </span>
            <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-stone-700">
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <ClockIcon size={16} /> {formatTime(o.createdAt, timezone)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <TableIcon size={16} /> {o.tableLabel}
              </span>
              <span className="tabular-nums">
                {o.itemCount} item{o.itemCount === 1 ? "" : "s"}
              </span>
              <CancelledNote count={o.cancelledCount} />
            </span>
            <span className="mt-3 flex items-center justify-between border-t border-sand pt-3">
              <span className="text-sm text-stone-500">Total</span>
              <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
                {formatMoney(o.total, o.currencyCode)} <ChevronRightIcon size={16} className="text-stone-500" />
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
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
