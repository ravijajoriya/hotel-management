"use client";

import { useEffect, useMemo, useState } from "react";
import { CancelItemModal, type CancellableItem } from "@/components/cancel-item-modal";
import {
  AlertTriangleIcon,
  BellIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClocheIcon,
  DiningTableIcon,
  FileTextIcon,
  SendIcon,
  UserIcon,
  UtensilsIcon,
  VolumeIcon,
  VolumeOffIcon,
  XCircleIcon,
} from "@/components/icons";
import { ReasonModal } from "@/components/reason-modal";
import { usePageHeader } from "@/components/staff-shell";
import { Alert, Badge, Button, ITEM_STATUS_TONE, Modal, type Tone } from "@/components/ui";
import { useStaff } from "@/components/staff-context";
import { api, ApiError } from "@/lib/api";
import { ageLabel, formatMoney, formatTime, ITEM_STATUS_LABEL, ORDER_STATUS_LABEL, REQUEST_TYPE_LABEL } from "@/lib/format";
import { useArrivalSound } from "@/lib/use-arrival-sound";
import { usePolling } from "@/lib/use-polling";

type Request = {
  id: string;
  type: string;
  message: string | null;
  status: string;
  version: number;
  table: { id: string; label: string; area: string | null };
  orderNumber: number | null;
  orderItem: { id: string; name: string; quantity: number; status: string; version: number } | null;
  assignedTo: string | null;
  assignedToMe: boolean;
  lastNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
};
type Item = {
  id: string;
  name: string;
  quantity: number;
  selectedOptions: { value: string }[];
  spiceLevel: string | null;
  sweetnessLevel: string | null;
  note: string | null;
  status: string;
  version: number;
  lineTotal: string;
  cancellationReason: string | null;
};
type Order = { id: string; orderNumber: number; status: string; total: string; createdAt: string; guestNote: string | null; items: Item[] };
type Table = {
  id: string;
  label: string;
  area: string | null;
  session: { id: string; openedAt: string } | null;
  openRequests: number;
  billTotal: string;
  currencyCode: string | null;
  orders: Order[];
};
type Snapshot = { serverTime: string; requests: Request[]; recentRequests: Request[]; tables: Table[] };
type Cancelling = { item: CancellableItem; reason?: string; requestId?: string };

const REQUEST_STATUS_TONE: Record<string, Tone> = { open: "red", acknowledged: "amber", in_progress: "blue", resolved: "green", dismissed: "gray" };
const REQUEST_STATUS_LABEL: Record<string, string> = { open: "Open", acknowledged: "Acknowledged", in_progress: "In progress", resolved: "Resolved", dismissed: "Dismissed" };
const STALE_MINUTES = 3;
const CANCELLABLE = ["queued", "accepted", "cooking", "ready", "rejected"];

const panel = "rounded-2xl border border-sand bg-white/55 shadow-[0_1px_3px_rgba(22,33,43,0.05)]";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function FloorPage() {
  const staff = useStaff();
  const [clockOffset, setClockOffset] = useState(0);
  const { data, error, refresh } = usePolling(async (signal) => {
    const s = await api<Snapshot>("/api/staff/floor", { signal });
    setClockOffset(new Date(s.serverTime).getTime() - Date.now());
    return s;
  }, 4000);
  const [mineOnly, setMineOnly] = useState(false);
  const [showRecent, setShowRecent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<Request | null>(null);
  const [cancelling, setCancelling] = useState<Cancelling | null>(null);
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const sound = useArrivalSound(data?.requests.map((r) => r.id));

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  const nowServer = now + clockOffset;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Action failed. Please try again.");
    } finally {
      await refresh();
      setBusy(null);
    }
  }

  const actOnRequest = (r: Request, action: string, note?: string) =>
    run(`req-${r.id}`, () => api(`/api/staff/service-requests/${r.id}`, { method: "PATCH", body: { action, expectedVersion: r.version, note } }));
  const setItemStatus = (i: Item, status: string) =>
    run(`item-${i.id}`, () => api(`/api/staff/order-items/${i.id}/status`, { method: "PATCH", body: { status, expectedVersion: i.version } }));
  const closeSession = (t: Table) =>
    run(`table-${t.id}`, async () => {
      if (!confirm(`Close Table ${t.label}? Guests' phones will stop working for this table and the next party starts fresh.`)) return;
      await api(`/api/staff/tables/${t.id}/close-session`, { method: "POST" });
    });

  const requests = useMemo(() => (data?.requests ?? []).filter((r) => !mineOnly || r.assignedToMe || r.status === "open"), [data, mineOnly]);
  const seated = data?.tables.filter((t) => t.session) ?? [];
  const free = data?.tables.filter((t) => !t.session) ?? [];
  const readyCount = seated.flatMap((t) => t.orders.flatMap((o) => o.items)).filter((i) => i.status === "ready").length;
  const openCount = data?.requests.length ?? 0;
  const detailsTable = seated.find((t) => t.id === detailsFor) ?? null;

  usePageHeader(
    <div className="flex items-center gap-5">
      <h1 className="font-display text-2xl font-semibold text-ink lg:text-[32px]">Floor</h1>
      <span className="hidden h-9 w-px bg-sand xl:block" aria-hidden="true" />
      <Counters requests={openCount} ready={readyCount} className="hidden xl:flex" />
    </div>,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Counters requests={openCount} ready={readyCount} className="xl:hidden" />
        <div className="flex w-full gap-3 sm:ml-auto sm:w-auto">
          <label className="relative block min-w-0 flex-1 sm:flex-none">
            <span className="sr-only">Which requests to show</span>
            <select
              value={mineOnly ? "mine" : "all"}
              onChange={(e) => setMineOnly(e.target.value === "mine")}
              className="h-12 w-full appearance-none rounded-xl sm:w-56 border border-sand bg-white/85 pl-4 pr-10 text-[17px] text-ink shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            >
              <option value="all">Showing: all</option>
              <option value="mine">Showing: mine + new</option>
            </select>
            <ChevronDownIcon size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-forest-900" />
          </label>
          <button
            type="button"
            onClick={sound.toggle}
            aria-pressed={sound.enabled}
            className="flex h-12 flex-none items-center gap-2.5 whitespace-nowrap rounded-xl border border-sand bg-white/85 px-4 text-[17px] sm:px-5 text-ink shadow-sm hover:bg-white"
          >
            {sound.enabled ? <VolumeIcon size={20} /> : <VolumeOffIcon size={20} />}
            Sound {sound.enabled ? "on" : "off"}
          </button>
        </div>
      </div>

      {notice && <Alert tone="amber">{notice}</Alert>}
      {error && <Alert>Can&apos;t reach the server: {error.message}. Showing the last update.</Alert>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)]">
        {/* Requests come first in reading order (and on narrow screens): they're the urgent part. */}
        <section aria-labelledby="requests-h" className={`${panel} p-4 sm:p-5 xl:order-2 xl:min-h-[calc(100dvh-14.5rem)]`}>
          <div className="flex items-center justify-between gap-3">
            <h2 id="requests-h" className="text-2xl font-semibold text-ink">
              Service requests
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold ${openCount ? "bg-red-700 text-white" : "bg-stone-200/70 text-stone-700"}`}
            >
              <BellIcon size={18} /> {openCount} open
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {!data ? (
              <p className="text-stone-500">Loading…</p>
            ) : requests.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-300 px-4 py-8 text-center">
                <p className="font-medium text-stone-700">No open requests</p>
                <p className="mt-1 text-sm text-stone-500">Guest requests appear here as soon as they&apos;re made.</p>
              </div>
            ) : (
              requests.map((r) => (
                <RequestCard
                  key={r.id}
                  request={r}
                  nowServer={nowServer}
                  busy={busy === `req-${r.id}`}
                  onAct={(action) => actOnRequest(r, action)}
                  onDismiss={() => setDismissing(r)}
                  onCancelItem={() => setCancelling({ item: { ...r.orderItem! }, reason: r.message ?? "Guest asked to cancel", requestId: r.id })}
                />
              ))
            )}
          </div>

          <div className="mt-5 border-t border-sand pt-4">
            <button
              type="button"
              onClick={() => setShowRecent((s) => !s)}
              aria-expanded={showRecent}
              aria-controls="recent-requests"
              className="flex w-full items-center gap-3 rounded-xl border border-sand bg-cream-dark/60 px-4 py-3 text-left text-[17px] font-semibold text-ink hover:bg-cream-dark"
            >
              <ChevronRightIcon size={18} className={`transition-transform ${showRecent ? "rotate-90" : ""}`} />
              Recently handled requests ({data?.recentRequests.length ?? 0})
            </button>
            {showRecent && data && (
              <ul id="recent-requests" className="mt-2 divide-y divide-sand rounded-xl border border-sand bg-white">
                {data.recentRequests.length === 0 && <li className="px-4 py-3 text-sm text-stone-500">Nothing in the last two hours.</li>}
                {data.recentRequests.map((r) => (
                  <li key={r.id} className="px-4 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>Table {r.table.label}</strong> · {REQUEST_TYPE_LABEL[r.type]}
                      </span>
                      <Badge tone={REQUEST_STATUS_TONE[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
                    </div>
                    <p className="mt-0.5 text-stone-500">
                      {[r.assignedTo, r.resolvedAt && formatTime(r.resolvedAt, staff.timezone), r.lastNote].filter(Boolean).join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section aria-labelledby="tables-h" className={`${panel} p-4 sm:p-5 xl:order-1 xl:min-h-[calc(100dvh-14.5rem)]`}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <h2 id="tables-h" className="text-2xl font-semibold text-ink">
              Tables
            </h2>
            <ul className="flex gap-2.5" aria-label="Table counts">
              <li className="inline-flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-1.5 text-[15px] font-medium text-ink">
                <span className="h-3.5 w-3.5 rounded-[4px] bg-forest-700" aria-hidden="true" /> Occupied ({seated.length})
              </li>
              <li className="inline-flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-1.5 text-[15px] font-medium text-ink">
                <span className="h-3.5 w-3.5 rounded-[4px] border-2 border-forest-700" aria-hidden="true" /> Free ({free.length})
              </li>
            </ul>
          </div>

          {data && seated.length === 0 && (
            <div className="mt-4 rounded-xl border border-dashed border-stone-300 px-4 py-8 text-center">
              <p className="font-medium text-stone-700">No tables are seated</p>
              <p className="mt-1 text-sm text-stone-500">A table appears here once a guest scans its QR code.</p>
            </div>
          )}

          {seated.length > 0 && (
            <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4" aria-label="Occupied tables">
              {seated.map((t) => (
                <li key={t.id}>
                  <TableCard
                    table={t}
                    timezone={staff.timezone}
                    busyKey={busy}
                    onDetails={() => setDetailsFor(t.id)}
                    onClose={() => closeSession(t)}
                    onItemStatus={setItemStatus}
                    onCancel={(item, reason) => setCancelling({ item, reason })}
                  />
                </li>
              ))}
            </ul>
          )}

          {free.length > 0 && (
            <div className="mt-7">
              <h3 className="text-xl font-semibold text-ink">Free tables ({free.length})</h3>
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Free tables">
                {free.map((t) => (
                  <li
                    key={t.id}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-brand-500/35 bg-brand-50/80 px-3 py-4 text-forest-800"
                  >
                    <DiningTableIcon size={30} />
                    <span className="text-xl font-bold text-ink">{t.label}</span>
                    <span className="sr-only">free{t.area ? `, ${t.area}` : ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {detailsTable && !cancelling && (
        <TableDetailsModal
          table={detailsTable}
          timezone={staff.timezone}
          onClose={() => setDetailsFor(null)}
          onCancel={(item) => setCancelling({ item })}
        />
      )}
      {cancelling && (
        <CancelItemModal
          item={cancelling.item}
          initialReason={cancelling.reason}
          serviceRequestId={cancelling.requestId}
          onClose={() => setCancelling(null)}
          onDone={async () => {
            setCancelling(null);
            setNotice(null);
            await refresh();
          }}
        />
      )}
      {dismissing && (
        <ReasonModal
          title={`Dismiss request from Table ${dismissing.table.label}`}
          description="Use this when the request isn't needed (e.g. made by mistake). The guest sees it as closed."
          label="Reason"
          confirmLabel="Dismiss request"
          required
          onClose={() => setDismissing(null)}
          onConfirm={async (reason) => {
            const r = dismissing;
            setDismissing(null);
            await actOnRequest(r, "dismiss", reason);
          }}
        />
      )}
    </div>
  );
}

function Counters({ requests, ready, className = "" }: { requests: number; ready: number; className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center gap-3 ${className}`} aria-label="Floor status">
      <li
        className={`inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[17px] font-semibold ${
          requests ? "bg-red-100 text-red-800" : "bg-stone-200/60 text-stone-700"
        }`}
      >
        <BellIcon size={20} /> Requests {requests}
      </li>
      <li
        className={`inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[17px] font-semibold ${
          ready ? "bg-emerald-100 text-emerald-900" : "bg-brand-50 text-forest-800"
        }`}
      >
        <ClocheIcon size={20} /> Ready to serve {ready}
      </li>
    </ul>
  );
}

function RequestCard({
  request: r,
  nowServer,
  busy,
  onAct,
  onDismiss,
  onCancelItem,
}: {
  request: Request;
  nowServer: number;
  busy: boolean;
  onAct: (action: "acknowledge" | "resolve") => void;
  onDismiss: () => void;
  onCancelItem: () => void;
}) {
  const mins = (nowServer - new Date(r.createdAt).getTime()) / 60000;
  const stale = r.status === "open" && mins >= STALE_MINUTES;
  const item = r.orderItem;
  const itemStatus = item ? (ITEM_STATUS_LABEL[item.status] ?? item.status).toLowerCase() : null;
  return (
    <article
      aria-labelledby={`req-${r.id}`}
      className={`rounded-2xl border bg-white p-4 shadow-[0_1px_3px_rgba(22,33,43,0.06)] sm:p-5 ${stale ? "border-red-300" : "border-sand"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`req-${r.id}`} className="text-2xl font-bold text-ink">
            Table {r.table.label}
          </h3>
          <p className="mt-0.5 text-lg font-medium text-ink">{REQUEST_TYPE_LABEL[r.type] ?? r.type}</p>
        </div>
        <span
          className={`flex-none whitespace-nowrap rounded-lg px-2.5 py-1 font-semibold tabular-nums ${stale ? "bg-red-100 text-red-800" : "bg-stone-100 text-stone-700"}`}
        >
          {ageLabel(r.createdAt, nowServer)} ago
          {stale && <span className="sr-only"> (waiting a long time)</span>}
        </span>
      </div>

      {(r.status !== "open" || r.assignedTo) && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-600">
          <Badge tone={REQUEST_STATUS_TONE[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
          {r.assignedTo && <span>Handled by {r.assignedToMe ? "you" : r.assignedTo}</span>}
        </p>
      )}

      {item && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3.5 py-2.5 text-amber-900">
          Cancel {item.quantity} × {item.name}
          {r.orderNumber && ` (order #${r.orderNumber})`} · now {itemStatus}
        </p>
      )}
      {r.message && <p className="mt-3 italic text-stone-700">“{r.message}”</p>}

      {item && item.status === "served" && (
        <div className="mt-3 flex gap-3" role="note">
          <AlertTriangleIcon size={24} className="mt-0.5 flex-none text-red-700" />
          <p>
            <strong className="block font-semibold text-red-800">Already served, so it can&apos;t be cancelled.</strong>
            <span className="text-stone-700">Explain to the guest, then dismiss.</span>
          </p>
        </div>
      )}
      {item && item.status === "cancelled" && <p className="mt-3 text-stone-600">This item is already cancelled.</p>}

      <div className="mt-4 flex flex-wrap gap-2.5">
        {item && CANCELLABLE.includes(item.status) && (
          <Button variant="danger" onClick={onCancelItem} className="flex-1 basis-full sm:basis-auto">
            Cancel item
          </Button>
        )}
        {r.status === "open" && (
          <Button onClick={() => onAct("acknowledge")} loading={busy} className="flex-1 whitespace-nowrap">
            {!busy && <SendIcon size={18} />} On my way
          </Button>
        )}
        <Button variant="secondary" onClick={() => onAct("resolve")} loading={busy} className="flex-1 whitespace-nowrap">
          {!busy && <CheckCircleIcon size={18} />} Done
        </Button>
        <Button variant="secondary" onClick={onDismiss} className="flex-1 whitespace-nowrap">
          <XCircleIcon size={18} /> Dismiss
        </Button>
      </div>
    </article>
  );
}

function TableCard({
  table: t,
  timezone,
  busyKey,
  onDetails,
  onClose,
  onItemStatus,
  onCancel,
}: {
  table: Table;
  timezone: string;
  busyKey: string | null;
  onDetails: () => void;
  onClose: () => void;
  onItemStatus: (i: Item, status: string) => void;
  onCancel: (item: Item, reason: string) => void;
}) {
  const items = t.orders.flatMap((o) => o.items.map((i) => ({ ...i, orderNumber: o.orderNumber })));
  const ready = items.filter((i) => i.status === "ready");
  const rejected = items.filter((i) => i.status === "rejected");
  return (
    <article
      aria-labelledby={`table-${t.id}`}
      className="flex h-full flex-col rounded-2xl border border-l-4 border-sand border-l-forest-700 bg-white p-4 shadow-[0_1px_3px_rgba(22,33,43,0.06)]"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 flex-none items-center justify-center rounded-xl bg-brand-50 text-forest-700">
          <DiningTableIcon size={26} />
        </span>
        <h3 id={`table-${t.id}`} className="min-w-0 flex-1 self-center text-xl font-bold text-ink">
          Table {t.label}
          <span className="sr-only">, occupied</span>
        </h3>
        <div className="flex flex-col items-end gap-1.5 text-right">
          {t.openRequests > 0 && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-red-100 px-2 py-0.5 text-sm font-semibold text-red-800">
              <BellIcon size={15} /> {plural(t.openRequests, "request")}
            </span>
          )}
          {t.currencyCode && <span className="whitespace-nowrap font-semibold tabular-nums text-ink">Bill {formatMoney(t.billTotal, t.currencyCode)}</span>}
        </div>
      </div>

      <dl className="mt-4 space-y-2 text-stone-700">
        <div className="flex items-center gap-2.5">
          <dt className="flex-none">
            <UserIcon size={19} />
            <span className="sr-only">Seated</span>
          </dt>
          <dd>
            Seated {formatTime(t.session!.openedAt, timezone)}
            {t.area && ` · ${t.area}`}
          </dd>
        </div>
        <div className="flex items-center gap-2.5">
          <dt className="flex-none">
            <UtensilsIcon size={19} />
            <span className="sr-only">Orders</span>
          </dt>
          <dd>
            {plural(t.orders.length, "order")} · {plural(items.length, "item")}
          </dd>
        </div>
      </dl>

      {ready.length > 0 && (
        <div className="mt-3 rounded-xl bg-emerald-50 p-3">
          <p className="text-sm font-semibold text-emerald-900">Ready to serve</p>
          <ul className="mt-1 space-y-2">
            {ready.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2">
                <span>
                  {i.quantity} × {i.name} <span className="text-xs text-stone-500">#{i.orderNumber}</span>
                </span>
                <Button size="sm" onClick={() => onItemStatus(i, "served")} loading={busyKey === `item-${i.id}`}>
                  Mark served
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {rejected.length > 0 && (
        <div className="mt-3 rounded-xl bg-red-50 p-3">
          <p className="text-sm font-semibold text-red-900">Kitchen can&apos;t make these. Check with the guest.</p>
          <ul className="mt-1 space-y-2">
            {rejected.map((i) => (
              <li key={i.id} className="space-y-2">
                <span>
                  {i.quantity} × {i.name} <span className="text-xs text-stone-500">#{i.orderNumber}</span>
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => onItemStatus(i, "queued")} loading={busyKey === `item-${i.id}`}>
                    Guest will wait: send back to kitchen
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => onCancel(i, "Unavailable: guest chose to cancel")}>
                    Cancel item
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-auto grid grid-cols-2 gap-2.5 pt-4">
        <Button variant="secondary" onClick={onDetails} aria-label={`Open details for Table ${t.label}`} className="whitespace-nowrap px-3">
          <FileTextIcon size={18} /> Open details
        </Button>
        <Button
          onClick={onClose}
          loading={busyKey === `table-${t.id}`}
          aria-label={`Close Table ${t.label} (guests have left)`}
          className="whitespace-nowrap px-3"
        >
          {busyKey !== `table-${t.id}` && <CheckCircleIcon size={18} />} Close table
        </Button>
      </div>
    </article>
  );
}

/** The table's orders and items (live from the floor poll), with per-item cancel where allowed. */
function TableDetailsModal({ table: t, timezone, onClose, onCancel }: { table: Table; timezone: string; onClose: () => void; onCancel: (item: Item) => void }) {
  return (
    <Modal title={`Table ${t.label} · ${plural(t.orders.length, "order")}`} onClose={onClose}>
      <div className="space-y-5 text-sm">
        <p className="text-stone-600">
          Seated {formatTime(t.session!.openedAt, timezone)}
          {t.area && ` · ${t.area}`}
          {t.currencyCode && (
            <>
              {" · "}
              <strong className="text-ink">Bill {formatMoney(t.billTotal, t.currencyCode)}</strong>
            </>
          )}
        </p>
        {t.orders.map((o) => (
          <div key={o.id}>
            <p className="font-semibold">
              #{o.orderNumber} · {formatTime(o.createdAt, timezone)} · {ORDER_STATUS_LABEL[o.status]}
            </p>
            {o.guestNote && <p className="italic text-stone-600">“{o.guestNote}”</p>}
            <ul className="mt-1 divide-y divide-stone-100">
              {o.items.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-2 py-2">
                  <span>
                    <span className={i.status === "cancelled" ? "text-stone-400 line-through" : ""}>
                      {i.quantity} × {i.name}
                    </span>
                    {i.selectedOptions.length > 0 && <span className="text-stone-500"> · {i.selectedOptions.map((s) => s.value).join(", ")}</span>}
                    {i.status === "cancelled" && i.cancellationReason && <span className="block text-xs text-stone-500">Cancelled: {i.cancellationReason}</span>}
                  </span>
                  <span className="flex flex-none items-center gap-2">
                    <Badge tone={ITEM_STATUS_TONE[i.status] ?? "gray"}>{ITEM_STATUS_LABEL[i.status]}</Badge>
                    {CANCELLABLE.includes(i.status) && (
                      <button
                        type="button"
                        className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                        onClick={() => onCancel(i)}
                        aria-label={`Cancel ${i.quantity} × ${i.name}`}
                      >
                        Cancel
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Modal>
  );
}
