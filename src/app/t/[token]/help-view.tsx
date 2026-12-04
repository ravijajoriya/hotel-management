"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, Modal, Textarea, type Tone } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { formatTime, ITEM_STATUS_LABEL, REQUEST_TYPE_LABEL } from "@/lib/format";
import type { GuestOrder } from "./types";

export type GuestRequest = {
  id: string;
  type: string;
  message: string | null;
  orderItemId: string | null;
  status: string;
  createdAt: string;
};

const QUICK: { type: string; label: string; icon: string }[] = [
  { type: "waiter", label: "Call waiter", icon: "🙋" },
  { type: "water", label: "Water", icon: "💧" },
  { type: "cutlery", label: "Cutlery", icon: "🍴" },
  { type: "cleaning", label: "Clean table", icon: "🧽" },
  { type: "bill", label: "Request bill", icon: "🧾" },
];

const STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: "Sent", tone: "amber" },
  acknowledged: { label: "Staff on the way", tone: "blue" },
  in_progress: { label: "Being handled", tone: "blue" },
  resolved: { label: "Done", tone: "green" },
  dismissed: { label: "Closed", tone: "gray" },
};

export function HelpView({
  requests,
  orders,
  timezone,
  onChanged,
}: {
  requests: GuestRequest[] | null;
  orders: GuestOrder[] | null;
  timezone: string;
  onChanged: () => void;
}) {
  const [sending, setSending] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "green" | "red" | "blue"; text: string } | null>(null);
  const [dialog, setDialog] = useState<"cancel" | "other" | null>(null);

  const pending = new Set((requests ?? []).filter((r) => ["open", "acknowledged", "in_progress"].includes(r.status)).map((r) => r.type));

  async function send(type: string, extra: { message?: string; orderItemId?: string } = {}) {
    setSending(type);
    setMessage(null);
    try {
      const { deduplicated } = await api<{ deduplicated: boolean }>("/api/guest/service-requests", { body: { type, ...extra } });
      setMessage(
        deduplicated
          ? { tone: "blue", text: "We already have this request. A member of staff will be with you shortly." }
          : { tone: "green", text: `${REQUEST_TYPE_LABEL[type]}: request sent. A member of staff will be with you shortly.` },
      );
      setDialog(null);
      onChanged();
    } catch (err) {
      setMessage({ tone: "red", text: err instanceof ApiError ? err.message : "Could not send. Please try again or wave to a member of staff." });
    } finally {
      setSending(null);
    }
  }

  const cancellable = (orders ?? []).flatMap((o) =>
    o.items.filter((i) => !["served", "cancelled"].includes(i.status)).map((i) => ({ ...i, orderNumber: o.orderNumber })),
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Need something?</h2>
        <p className="text-sm text-stone-600">Tap once and a member of staff will come to your table.</p>
      </div>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {QUICK.map((q) => (
          <button
            key={q.type}
            onClick={() => send(q.type)}
            disabled={sending !== null}
            className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border border-stone-200 bg-white p-3 text-center font-semibold shadow-sm hover:border-brand-500 disabled:opacity-60"
          >
            <span className="text-2xl" aria-hidden="true">
              {q.icon}
            </span>
            {q.label}
            {pending.has(q.type) && <span className="text-xs font-medium text-amber-700">Requested</span>}
          </button>
        ))}
        <button
          onClick={() => setDialog("other")}
          className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border border-stone-200 bg-white p-3 font-semibold shadow-sm hover:border-brand-500"
        >
          <span className="text-2xl" aria-hidden="true">
            💬
          </span>
          Something else
        </button>
      </div>

      <Card className="p-4">
        <h3 className="font-semibold">Change or cancel an item</h3>
        <p className="mt-1 text-sm text-stone-600">
          Orders go straight to the kitchen, so changes are made by our staff. Ask here and a waiter will confirm with you.
        </p>
        <Button className="mt-3" variant="secondary" onClick={() => setDialog("cancel")} disabled={cancellable.length === 0}>
          {cancellable.length === 0 ? "Nothing to cancel" : "Ask to cancel an item"}
        </Button>
      </Card>

      {requests && requests.length > 0 && (
        <section aria-labelledby="my-requests">
          <h3 id="my-requests" className="mb-2 font-semibold">
            Your requests
          </h3>
          <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
            {requests.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{REQUEST_TYPE_LABEL[r.type] ?? r.type}</p>
                  <p className="truncate text-sm text-stone-500">
                    {formatTime(r.createdAt, timezone)}
                    {r.message && ` · ${r.message}`}
                  </p>
                </div>
                <Badge tone={STATUS[r.status]?.tone ?? "gray"}>{STATUS[r.status]?.label ?? r.status}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      {dialog === "cancel" && (
        <CancelDialog items={cancellable} sending={sending === "cancel_item"} onClose={() => setDialog(null)} onSend={(orderItemId, reason) => send("cancel_item", { orderItemId, message: reason || undefined })} />
      )}
      {dialog === "other" && <OtherDialog sending={sending === "other"} onClose={() => setDialog(null)} onSend={(text) => send("other", { message: text })} />}
    </div>
  );
}

function CancelDialog({
  items,
  sending,
  onClose,
  onSend,
}: {
  items: (GuestOrder["items"][number] & { orderNumber: number })[];
  sending: boolean;
  onClose: () => void;
  onSend: (orderItemId: string, reason: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  return (
    <Modal
      title="Ask to cancel an item"
      onClose={onClose}
      footer={
        <Button className="w-full" size="lg" disabled={!selected} loading={sending} onClick={() => selected && onSend(selected, reason.trim())}>
          Send to a waiter
        </Button>
      }
    >
      <p className="text-sm text-stone-600">A waiter will check with the kitchen and confirm. Items already being cooked may not be cancellable.</p>
      <fieldset className="mt-4 space-y-2">
        <legend className="sr-only">Item</legend>
        {items.map((i) => (
          <label key={i.id} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 ${selected === i.id ? "border-brand-500 bg-brand-50" : "border-stone-200"}`}>
            <input type="radio" name="cancel-item" className="h-5 w-5 accent-brand-600" checked={selected === i.id} onChange={() => setSelected(i.id)} />
            <span className="flex-1">
              {i.quantity} × {i.name} <span className="text-xs text-stone-500">order #{i.orderNumber}</span>
            </span>
            <span className="text-xs text-stone-500">{ITEM_STATUS_LABEL[i.status]}</span>
          </label>
        ))}
      </fieldset>
      <label className="mt-4 block">
        <span className="text-sm font-semibold">Reason (optional)</span>
        <Textarea className="mt-1" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. ordered twice" />
      </label>
    </Modal>
  );
}

function OtherDialog({ sending, onClose, onSend }: { sending: boolean; onClose: () => void; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <Modal
      title="What do you need?"
      onClose={onClose}
      footer={
        <Button className="w-full" size="lg" disabled={!text.trim()} loading={sending} onClick={() => onSend(text.trim())}>
          Send
        </Button>
      }
    >
      <Textarea rows={3} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. a high chair, more napkins" autoFocus />
    </Modal>
  );
}
