"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal } from "@/components/ui";
import { useStaff } from "@/components/staff-context";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { usePolling } from "@/lib/use-polling";

type Table = {
  id: string;
  label: string;
  area: string | null;
  capacity: number | null;
  isActive: boolean;
  activeQr: { id: string; createdAt: string } | null;
  openSession: { id: string; openedAt: string } | null;
};
type IssuedQr = { tableId: string; label: string; url: string; svg: string };

export default function TablesPage() {
  const staff = useStaff();
  const { data, error, refresh } = usePolling((signal) => api<{ tables: Table[] }>("/api/admin/tables", { signal }), 15000);
  const [editing, setEditing] = useState<Table | "new" | null>(null);
  const [issued, setIssued] = useState<IssuedQr | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  const issue = (t: Table) =>
    act(`qr-${t.id}`, async () => {
      if (t.activeQr && !confirm(`Issue a new QR for ${t.label}? The current printed QR will stop working.`)) return;
      setIssued(await api<IssuedQr>(`/api/admin/tables/${t.id}/qr`, { method: "POST" }));
    });
  const revoke = (t: Table) =>
    act(`revoke-${t.id}`, async () => {
      if (!confirm(`Revoke the QR for ${t.label}? Guests will not be able to order from it until a new QR is issued.`)) return;
      await api(`/api/admin/tables/${t.id}/qr`, { method: "DELETE" });
    });
  const closeSession = (t: Table) =>
    act(`close-${t.id}`, async () => {
      if (!confirm(`Close the open session at ${t.label}? The next guests will start a fresh session.`)) return;
      await api(`/api/staff/tables/${t.id}/close-session`, { method: "POST" });
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Tables &amp; QR codes</h1>
          <p className="text-sm text-stone-500">
            Each table&apos;s QR holds a secret link. Only a hash is stored, so a new QR is issued rather than re-shown.
          </p>
        </div>
        <Button onClick={() => setEditing("new")}>Add table</Button>
      </div>
      {(error || actionError) && <Alert>{actionError ?? error?.message}</Alert>}
      {!data ? (
        <p className="text-stone-500">Loading…</p>
      ) : data.tables.length === 0 ? (
        <EmptyState title="No tables yet">Add a table, then issue its QR code.</EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.tables.map((t) => (
            <Card key={t.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-xl font-semibold">{t.label}</h2>
                  <p className="text-sm text-stone-500">
                    {[t.area, t.capacity && `${t.capacity} seats`].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {!t.isActive && <Badge tone="red">Inactive</Badge>}
                  {t.activeQr ? <Badge tone="green">QR active</Badge> : <Badge tone="amber">No QR</Badge>}
                  {t.openSession && <Badge tone="blue">Guests seated</Badge>}
                </div>
              </div>
              {t.activeQr && (
                <p className="mt-2 text-xs text-stone-500">QR issued {formatDateTime(t.activeQr.createdAt, staff.timezone)}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => issue(t)} loading={busy === `qr-${t.id}`}>
                  {t.activeQr ? "New QR" : "Issue QR"}
                </Button>
                {t.activeQr && (
                  <Button size="sm" variant="secondary" onClick={() => revoke(t)} loading={busy === `revoke-${t.id}`}>
                    Revoke QR
                  </Button>
                )}
                {t.openSession && (
                  <Button size="sm" variant="secondary" onClick={() => closeSession(t)} loading={busy === `close-${t.id}`}>
                    Close session
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                  Edit
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {editing && (
        <TableForm
          table={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refresh();
          }}
        />
      )}
      {issued && <QrModal qr={issued} onClose={() => setIssued(null)} />}
    </div>
  );
}

function TableForm({ table, onClose, onSaved }: { table: Table | null; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(table?.label ?? "");
  const [area, setArea] = useState(table?.area ?? "");
  const [capacity, setCapacity] = useState(table?.capacity?.toString() ?? "");
  const [isActive, setIsActive] = useState(table?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = { label, area: area || null, capacity: capacity ? Number(capacity) : null, isActive };
    try {
      if (table) await api(`/api/admin/tables/${table.id}`, { method: "PATCH", body });
      else await api("/api/admin/tables", { body });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Save failed");
      setSaving(false);
    }
  }

  return (
    <Modal title={table ? `Edit ${table.label}` : "Add table"} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Label" hint="Shown to guests, e.g. T4 or Poolside 2">
          <Input required maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Area">
          <Input maxLength={60} value={area} onChange={(e) => setArea(e.target.value)} />
        </Field>
        <Field label="Seats">
          <Input type="number" min={1} max={100} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          Active (inactive tables cannot be ordered from)
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function QrModal({ qr, onClose }: { qr: IssuedQr; onClose: () => void }) {
  const download = () => {
    const blob = new Blob([qr.svg], { type: "image/svg+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `table-${qr.label}-qr.svg`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <Modal
      title={`QR for ${qr.label}`}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => window.print()}>
            Print
          </Button>
          <Button onClick={download}>Download SVG</Button>
        </div>
      }
    >
      <Alert tone="amber">Save or print this now. For security it can&apos;t be shown again; issue a new QR if it&apos;s lost.</Alert>
      <div className="mx-auto mt-4 w-64" dangerouslySetInnerHTML={{ __html: qr.svg }} />
      <p className="mt-2 text-center text-lg font-semibold">Table {qr.label}</p>
      <p className="mt-2 break-all text-center text-xs text-stone-500">{qr.url}</p>
    </Modal>
  );
}
