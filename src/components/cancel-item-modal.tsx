"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { ITEM_STATUS_LABEL } from "@/lib/format";
import { Alert, Button, Field, Modal, Textarea } from "./ui";

export type CancellableItem = { id: string; name: string; quantity: number; status: string; version: number };

const IN_PROGRESS = ["cooking", "ready"];

/**
 * Staff cancellation of one item. A reason is always required; items the kitchen is already
 * cooking (or has ready) need an explicit "I've checked with the kitchen" confirmation.
 */
export function CancelItemModal({
  item,
  initialReason = "",
  serviceRequestId,
  onClose,
  onDone,
}: {
  item: CancellableItem;
  initialReason?: string;
  serviceRequestId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState(initialReason);
  const [confirmed, setConfirmed] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(IN_PROGRESS.includes(item.status));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const served = item.status === "served" || item.status === "cancelled";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api(`/api/staff/order-items/${item.id}/cancel`, {
        body: { reason: reason.trim(), expectedVersion: item.version, confirmInProgress: needsConfirm ? confirmed : undefined, serviceRequestId },
      });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.code === "CONFIRM_REQUIRED") {
        setNeedsConfirm(true);
        setError(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : "Could not cancel. Please try again.");
      }
      setSaving(false);
    }
  }

  return (
    <Modal title={`Cancel ${item.quantity} × ${item.name}`} onClose={onClose}>
      {served ? (
        <div className="space-y-4">
          <Alert tone="amber">
            {item.status === "served"
              ? "This item has already been served, so it can't be cancelled here. A manager can adjust the bill."
              : "This item is already cancelled."}
          </Alert>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-stone-600">
            Currently: <strong>{ITEM_STATUS_LABEL[item.status] ?? item.status}</strong>. The item is removed from the kitchen queue and the guest&apos;s
            bill straight away. Your name, the time and the reason are recorded.
          </p>
          {error && <Alert tone={needsConfirm && !confirmed ? "amber" : "red"}>{error}</Alert>}
          <Field label="Reason">
            <Textarea rows={2} required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="e.g. guest ordered twice" />
          </Field>
          {needsConfirm && (
            <label className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <input type="checkbox" className="mt-0.5 h-5 w-5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              The kitchen has already {item.status === "ready" ? "made" : "started"} this. I&apos;ve checked with them and want to cancel anyway.
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Keep item
            </Button>
            <Button type="submit" variant="danger" loading={saving} disabled={reason.trim().length < 3 || (needsConfirm && !confirmed)}>
              Cancel item
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
