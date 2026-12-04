"use client";

import { useEffect, useMemo, useState } from "react";
import { CancelItemModal, type CancellableItem } from "@/components/cancel-item-modal";
import { ReasonModal } from "@/components/reason-modal";
import { Alert, Badge, Button, Card, EmptyState, ITEM_STATUS_TONE, type Tone } from "@/components/ui";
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

const REQUEST_STATUS_TONE: Record<string, Tone> = { open: "red", acknowledged: "amber", in_progress: "blue", resolved: "green", dismissed: "gray" };
const REQUEST_STATUS_LABEL: Record<string, string> = { open: "Open", acknowledged: "Acknowledged", in_progress: "In progress", resolved: "Resolved", dismissed: "Dismissed" };
const STALE_MINUTES = 3;
const CANCELLABLE = ["queued", "accepted", "cooking", "ready", "rejected"];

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
  const [cancelling, setCancelling] = useState<{ item: CancellableItem; reason?: string; requestId?: string } | null>(null);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Floor</h1>
        <div className="flex gap-2">
          <Badge tone={requests.length ? "red" : "gray"}>Requests {data?.requests.length ?? 0}</Badge>
          <Badge tone={readyCount ? "green" : "gray"}>Ready to serve {readyCount}</Badge>
        </div>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="secondary" aria-pressed={mineOnly} onClick={() => setMineOnly((m) => !m)}>
            {mineOnly ? "Showing: mine + new" : "Showing: all"}
          </Button>
          <Button size="sm" variant="secondary" onClick={sound.toggle} aria-pressed={sound.enabled}>
            Sound {sound.enabled ? "on" : "off"}
          </Button>
        </div>
      </div>

      {notice && <Alert tone="amber">{notice}</Alert>}
      {error && <Alert>Can&apos;t reach the server: {error.message}. Showing the last update.</Alert>}

      {/* Service requests: oldest first, stay here until resolved or dismissed. */}
      <section aria-labelledby="requests-h">
        <h2 id="requests-h" className="mb-2 text-lg font-semibold">
          Service requests
        </h2>
        {!data ? (
          <p className="text-stone-500">Loading…</p>
        ) : requests.length === 0 ? (
          <EmptyState title="No open requests">Guest requests appear here as soon as they&apos;re made.</EmptyState>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {requests.map((r) => {
              const mins = (nowServer - new Date(r.createdAt).getTime()) / 60000;
              const stale = r.status === "open" && mins >= STALE_MINUTES;
              return (
                <Card key={r.id} className={`p-4 ${r.status === "open" ? "border-2 border-red-300" : ""} ${stale ? "bg-red-50" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xl font-bold">Table {r.table.label}</p>
                      <p className="font-semibold">{REQUEST_TYPE_LABEL[r.type] ?? r.type}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge tone={REQUEST_STATUS_TONE[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
                      <span className={`text-sm tabular-nums ${stale ? "font-bold text-red-700" : "text-stone-500"}`}>{ageLabel(r.createdAt, nowServer)} ago</span>
                    </div>
                  </div>
                  {r.orderItem && (
                    <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      Cancel {r.orderItem.quantity} × {r.orderItem.name}
                      {r.orderNumber && ` (order #${r.orderNumber})`} · now {ITEM_STATUS_LABEL[r.orderItem.status]?.toLowerCase()}
                    </p>
                  )}
                  {r.message && <p className="mt-2 text-sm italic text-stone-700">“{r.message}”</p>}
                  {r.assignedTo && <p className="mt-2 text-xs text-stone-500">Handled by {r.assignedToMe ? "you" : r.assignedTo}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {r.orderItem && CANCELLABLE.includes(r.orderItem.status) && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setCancelling({ item: { ...r.orderItem!, name: r.orderItem!.name }, reason: r.message ?? "Guest asked to cancel", requestId: r.id })}
                      >
                        Cancel item
                      </Button>
                    )}
                    {r.orderItem && !CANCELLABLE.includes(r.orderItem.status) && (
                      <p className="w-full text-sm text-stone-600">
                        {r.orderItem.status === "served" ? "Already served, so it can't be cancelled. Explain to the guest, then dismiss." : "Item already cancelled."}
                      </p>
                    )}
                    {r.status === "open" && (
                      <Button size="sm" onClick={() => actOnRequest(r, "acknowledge")} loading={busy === `req-${r.id}`}>
                        On my way
                      </Button>
                    )}
                    <Button size="sm" variant={r.status === "open" ? "secondary" : "primary"} onClick={() => actOnRequest(r, "resolve")} loading={busy === `req-${r.id}`}>
                      Done
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDismissing(r)}>
                      Dismiss
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Seated tables and their orders */}
      <section aria-labelledby="tables-h">
        <h2 id="tables-h" className="mb-2 text-lg font-semibold">
          Tables
        </h2>
        {data && seated.length === 0 && <EmptyState title="No tables are seated">A table appears here once a guest scans its QR code.</EmptyState>}
        <div className="grid gap-4 lg:grid-cols-2">
          {seated.map((t) => {
            const items = t.orders.flatMap((o) => o.items.map((i) => ({ ...i, orderNumber: o.orderNumber })));
            const ready = items.filter((i) => i.status === "ready");
            const rejected = items.filter((i) => i.status === "rejected");
            return (
              <Card key={t.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xl font-bold">Table {t.label}</p>
                    <p className="text-sm text-stone-500">
                      Seated {formatTime(t.session!.openedAt, staff.timezone)}
                      {t.area && ` · ${t.area}`}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {t.openRequests > 0 && <Badge tone="red">{t.openRequests} request{t.openRequests > 1 ? "s" : ""}</Badge>}
                    {t.currencyCode && <span className="font-semibold tabular-nums">Bill {formatMoney(t.billTotal, t.currencyCode)}</span>}
                  </div>
                </div>

                {ready.length > 0 && (
                  <div className="mt-3 rounded-xl bg-emerald-50 p-3">
                    <p className="text-sm font-semibold text-emerald-900">Ready to serve</p>
                    <ul className="mt-1 space-y-2">
                      {ready.map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-2">
                          <span>
                            {i.quantity} × {i.name} <span className="text-xs text-stone-500">#{i.orderNumber}</span>
                          </span>
                          <Button size="sm" onClick={() => setItemStatus(i, "served")} loading={busy === `item-${i.id}`}>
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
                        <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {i.quantity} × {i.name} <span className="text-xs text-stone-500">#{i.orderNumber}</span>
                          </span>
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" variant="secondary" onClick={() => setItemStatus(i, "queued")} loading={busy === `item-${i.id}`}>
                              Guest will wait: send back to kitchen
                            </Button>
                            <Button size="sm" variant="danger" onClick={() => setCancelling({ item: i, reason: "Unavailable: guest chose to cancel" })}>
                              Cancel item
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-stone-600">
                    {t.orders.length} order{t.orders.length === 1 ? "" : "s"} · {items.length} item{items.length === 1 ? "" : "s"}
                  </summary>
                  <div className="mt-2 space-y-3">
                    {t.orders.map((o) => (
                      <div key={o.id}>
                        <p className="text-sm font-semibold">
                          #{o.orderNumber} · {formatTime(o.createdAt, staff.timezone)} · {ORDER_STATUS_LABEL[o.status]}
                        </p>
                        {o.guestNote && <p className="text-sm italic text-stone-600">“{o.guestNote}”</p>}
                        {o.items.some((i) => i.status === "cancelled") && (
                          <p className="text-xs text-stone-500">
                            {o.items
                              .filter((i) => i.status === "cancelled")
                              .map((i) => `${i.name} cancelled: ${i.cancellationReason}`)
                              .join(" · ")}
                          </p>
                        )}
                        <ul className="mt-1 divide-y divide-stone-100">
                          {o.items.map((i) => (
                            <li key={i.id} className="flex items-start justify-between gap-2 py-1.5 text-sm">
                              <span className={i.status === "cancelled" ? "text-stone-400 line-through" : ""}>
                                {i.quantity} × {i.name}
                                {i.selectedOptions.length > 0 && <span className="text-stone-500"> · {i.selectedOptions.map((s) => s.value).join(", ")}</span>}
                              </span>
                              <span className="flex items-center gap-2">
                                <Badge tone={ITEM_STATUS_TONE[i.status] ?? "gray"}>{ITEM_STATUS_LABEL[i.status]}</Badge>
                                {CANCELLABLE.includes(i.status) && (
                                  <button className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50" onClick={() => setCancelling({ item: i })}>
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
                </details>

                <div className="mt-3 flex justify-end">
                  <Button size="sm" variant="ghost" onClick={() => closeSession(t)} loading={busy === `table-${t.id}`}>
                    Guests left: close table
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
        {free.length > 0 && <p className="mt-3 text-sm text-stone-500">Free tables: {free.map((t) => t.label).join(", ")}</p>}
      </section>

      <section>
        <button className="text-sm font-medium text-stone-600 underline" onClick={() => setShowRecent((s) => !s)} aria-expanded={showRecent}>
          {showRecent ? "Hide" : "Show"} recently handled requests ({data?.recentRequests.length ?? 0})
        </button>
        {showRecent && data && (
          <ul className="mt-2 divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
            {data.recentRequests.length === 0 && <li className="px-4 py-3 text-sm text-stone-500">Nothing in the last two hours.</li>}
            {data.recentRequests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span>
                  <strong>Table {r.table.label}</strong> · {REQUEST_TYPE_LABEL[r.type]}
                  {r.lastNote && <span className="text-stone-500"> · {r.lastNote}</span>}
                </span>
                <span className="text-stone-500">
                  <Badge tone={REQUEST_STATUS_TONE[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge> {r.assignedTo} ·{" "}
                  {r.resolvedAt && formatTime(r.resolvedAt, staff.timezone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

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
