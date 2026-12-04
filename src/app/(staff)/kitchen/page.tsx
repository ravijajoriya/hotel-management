"use client";

import { useEffect, useMemo, useState } from "react";
import { ReasonModal } from "@/components/reason-modal";
import { Alert, Badge, Button, EmptyState, ITEM_STATUS_TONE } from "@/components/ui";
import { useStaff } from "@/components/staff-context";
import { api, ApiError } from "@/lib/api";
import { ageLabel, formatTime, ITEM_STATUS_LABEL } from "@/lib/format";
import { useArrivalSound } from "@/lib/use-arrival-sound";
import { usePolling } from "@/lib/use-polling";

type Item = {
  id: string;
  name: string;
  quantity: number;
  selectedOptions: { option: string; value: string }[];
  spiceLevel: string | null;
  sweetnessLevel: string | null;
  note: string | null;
  allergens: string[];
  kitchenNote: string | null;
  status: string;
  version: number;
  cookingAt: string | null;
  readyAt: string | null;
};
type Ticket = {
  id: string;
  orderNumber: number;
  status: string;
  table: { label: string; area: string | null };
  guestNote: string | null;
  createdAt: string;
  acceptedBy: string | null;
  items: Item[];
};
type Cancellation = {
  id: string;
  name: string;
  quantity: number;
  orderNumber: number;
  tableLabel: string;
  reason: string | null;
  fromStatus: string | null;
  cancelledAt: string;
};
type Queue = { serverTime: string; tickets: Ticket[]; cancellations: Cancellation[] };

const NEXT: Record<string, { to: string; label: string } | undefined> = {
  queued: { to: "accepted", label: "Accept" },
  accepted: { to: "cooking", label: "Start cooking" },
  cooking: { to: "ready", label: "Mark ready" },
};
const IN_KITCHEN = ["queued", "accepted", "cooking"];

export default function KitchenPage() {
  const staff = useStaff();
  // Server clock minus device clock, so ticket ages are right even if the kitchen tablet's clock drifts.
  const [clockOffset, setClockOffset] = useState(0);
  const { data, error, refresh, setData } = usePolling(async (signal) => {
    const q = await api<Queue>("/api/kitchen/orders", { signal });
    setClockOffset(new Date(q.serverTime).getTime() - Date.now());
    return q;
  }, 4000);
  const [view, setView] = useState<"kitchen" | "ready">("kitchen");
  const [sortBy, setSortBy] = useState<"age" | "table">("age");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Item | null>(null);
  const [noting, setNoting] = useState<Item | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const sound = useArrivalSound(data ? [...data.tickets.map((t) => t.id), ...data.cancellations.map((c) => `x-${c.id}`)] : undefined);
  const [seenCancellations, setSeenCancellations] = useState<string[]>([]);
  const unseenCancellations = (data?.cancellations ?? []).filter((c) => !seenCancellations.includes(c.id));

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const tickets = useMemo(() => {
    const all = data?.tickets ?? [];
    const filtered = all.filter((t) =>
      view === "kitchen" ? t.items.some((i) => IN_KITCHEN.includes(i.status)) : t.items.some((i) => i.status === "ready"),
    );
    if (sortBy === "table") {
      return [...filtered].sort((a, b) => a.table.label.localeCompare(b.table.label, undefined, { numeric: true }) || a.createdAt.localeCompare(b.createdAt));
    }
    return filtered;
  }, [data, view, sortBy]);

  const counts = useMemo(() => {
    const items = (data?.tickets ?? []).flatMap((t) => t.items);
    return {
      newItems: items.filter((i) => i.status === "queued").length,
      cooking: items.filter((i) => i.status === "cooking").length,
      ready: items.filter((i) => i.status === "ready").length,
    };
  }, [data]);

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

  const advance = (item: Item, to: string, reason?: string) =>
    run(item.id, async () => {
      await api(`/api/kitchen/order-items/${item.id}/status`, { method: "PATCH", body: { status: to, expectedVersion: item.version, reason } });
      // Optimistic local update so the button responds instantly; the refresh confirms it.
      setData((q) => q && { ...q, tickets: q.tickets.map((t) => ({ ...t, items: t.items.map((i) => (i.id === item.id ? { ...i, status: to, version: i.version + 1 } : i)) })) });
    });

  const acceptTicket = (t: Ticket) => run(`ticket-${t.id}`, () => api(`/api/kitchen/orders/${t.id}/accept`, { method: "POST" }));

  const nowServer = now + clockOffset;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Kitchen</h1>
        <div className="flex gap-2 text-sm">
          <Badge tone="gray">New {counts.newItems}</Badge>
          <Badge tone="amber">Cooking {counts.cooking}</Badge>
          <Badge tone="green">Ready {counts.ready}</Badge>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <div className="flex rounded-xl border border-stone-300 bg-white p-1" role="tablist" aria-label="View">
            {(["kitchen", "ready"] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className="rounded-lg px-3 py-1.5 text-sm font-medium aria-selected:bg-brand-600 aria-selected:text-white"
              >
                {v === "kitchen" ? "In kitchen" : "Ready for pickup"}
              </button>
            ))}
          </div>
          <Button size="sm" variant="secondary" onClick={() => setSortBy((s) => (s === "age" ? "table" : "age"))}>
            Sort: {sortBy === "age" ? "Oldest first" : "By table"}
          </Button>
          <Button size="sm" variant="secondary" onClick={sound.toggle} aria-pressed={sound.enabled}>
            Sound {sound.enabled ? "on" : "off"}
          </Button>
        </div>
      </div>

      {unseenCancellations.length > 0 && (
        <div role="alert" className="space-y-2 rounded-2xl border-2 border-red-500 bg-red-50 p-4">
          <p className="text-lg font-bold text-red-800">Cancelled by floor staff: stop making these</p>
          <ul className="space-y-2">
            {unseenCancellations.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-red-900">
                  <strong>
                    {c.quantity} × {c.name}
                  </strong>{" "}
                  · Table {c.tableLabel} #{c.orderNumber}
                  {c.fromStatus && ` · was ${ITEM_STATUS_LABEL[c.fromStatus]?.toLowerCase() ?? c.fromStatus}`}
                  {c.reason && ` · “${c.reason}”`} · {formatTime(c.cancelledAt, staff.timezone)}
                </span>
                <Button size="sm" variant="secondary" onClick={() => setSeenCancellations((s) => [...s, c.id])}>
                  Got it
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {notice && <Alert tone="amber">{notice}</Alert>}
      {error && <Alert>Can&apos;t reach the server: {error.message}. Showing the last update.</Alert>}

      {!data ? (
        <p className="text-stone-500">Loading tickets…</p>
      ) : tickets.length === 0 ? (
        <EmptyState title={view === "kitchen" ? "No tickets in the kitchen" : "Nothing waiting for pickup"}>New orders appear here automatically.</EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tickets.map((t) => {
            const items = t.items.filter((i) => (view === "kitchen" ? i.status !== "ready" : i.status === "ready"));
            const isNew = t.items.some((i) => i.status === "queued");
            const mins = (nowServer - new Date(t.createdAt).getTime()) / 60000;
            const ageTone = mins >= 25 ? "border-red-500" : mins >= 15 ? "border-amber-500" : "border-stone-200";
            return (
              <article
                key={t.id}
                aria-label={`Table ${t.table.label}, order ${t.orderNumber}`}
                className={`flex flex-col rounded-2xl border-2 bg-white shadow-sm ${ageTone} ${isNew ? "ring-4 ring-brand-100" : ""}`}
              >
                <header className="flex items-start justify-between gap-2 border-b border-stone-100 px-4 py-3">
                  <div>
                    <p className="text-2xl font-bold">Table {t.table.label}</p>
                    <p className="text-sm text-stone-500">
                      #{t.orderNumber} · {formatTime(t.createdAt, staff.timezone)}
                      {t.acceptedBy && ` · accepted by ${t.acceptedBy}`}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {isNew && <Badge tone="blue">NEW</Badge>}
                    <span className={`text-lg font-semibold tabular-nums ${mins >= 25 ? "text-red-700" : mins >= 15 ? "text-amber-700" : ""}`}>
                      {ageLabel(t.createdAt, nowServer)}
                    </span>
                  </div>
                </header>
                {t.guestNote && <p className="mx-4 mt-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Order note: {t.guestNote}</p>}
                <ul className="flex-1 divide-y divide-stone-100 px-4">
                  {items.map((i) => {
                    const next = NEXT[i.status];
                    return (
                      <li key={i.id} className="py-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className={`text-lg font-semibold ${i.status === "rejected" ? "text-stone-400 line-through" : ""}`}>
                            {i.quantity} × {i.name}
                          </p>
                          <Badge tone={ITEM_STATUS_TONE[i.status] ?? "gray"}>{ITEM_STATUS_LABEL[i.status] ?? i.status}</Badge>
                        </div>
                        {i.selectedOptions.length > 0 && <p className="text-stone-700">{i.selectedOptions.map((o) => o.value).join(", ")}</p>}
                        {(i.spiceLevel || i.sweetnessLevel) && (
                          <p className="font-semibold text-orange-700">{[i.spiceLevel && `Spice: ${i.spiceLevel}`, i.sweetnessLevel && `Sweet: ${i.sweetnessLevel}`].filter(Boolean).join(" · ")}</p>
                        )}
                        {i.note && <p className="mt-1 rounded bg-yellow-50 px-2 py-1 font-medium text-yellow-900">“{i.note}”</p>}
                        {i.allergens.length > 0 && (
                          <p className="mt-1 text-sm font-semibold text-red-700" role="note">
                            ⚠ Allergens: {i.allergens.join(", ")}
                          </p>
                        )}
                        {i.kitchenNote && <p className="mt-1 text-sm text-stone-600">Kitchen note: {i.kitchenNote}</p>}
                        {i.status === "rejected" && <p className="mt-1 text-sm text-red-700">Unavailable: floor staff are checking with the guest.</p>}
                        <div className="mt-2 flex flex-wrap gap-2">
                          {next && (
                            <Button size="sm" onClick={() => advance(i, next.to)} loading={busy === i.id}>
                              {next.label}
                            </Button>
                          )}
                          {IN_KITCHEN.includes(i.status) && (
                            <Button size="sm" variant="secondary" onClick={() => setRejecting(i)}>
                              Unavailable
                            </Button>
                          )}
                          {i.status !== "rejected" && (
                            <Button size="sm" variant="ghost" onClick={() => setNoting(i)}>
                              {i.kitchenNote ? "Edit note" : "Add note"}
                            </Button>
                          )}
                          {i.status === "ready" && <span className="self-center text-sm text-emerald-700">Waiting for pickup</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {isNew && view === "kitchen" && (
                  <div className="border-t border-stone-100 p-3">
                    <Button className="w-full" onClick={() => acceptTicket(t)} loading={busy === `ticket-${t.id}`}>
                      Accept whole ticket
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {rejecting && (
        <ReasonModal
          title={`Mark ${rejecting.name} unavailable`}
          description="Floor staff will be told and will check with the guest whether to keep or cancel it."
          label="Reason"
          confirmLabel="Mark unavailable"
          required
          onClose={() => setRejecting(null)}
          onConfirm={async (reason) => {
            const item = rejecting;
            setRejecting(null);
            await advance(item, "rejected", reason);
          }}
        />
      )}
      {noting && (
        <ReasonModal
          title={`Kitchen note · ${noting.name}`}
          description="Visible to staff only."
          label="Note"
          confirmLabel="Save note"
          initial={noting.kitchenNote ?? ""}
          onClose={() => setNoting(null)}
          onConfirm={async (note) => {
            const item = noting;
            setNoting(null);
            await run(item.id, () => api(`/api/kitchen/order-items/${item.id}/note`, { body: { kitchenNote: note, expectedVersion: item.version } }));
          }}
        />
      )}
    </div>
  );
}
