"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, type Tone } from "@/components/ui";
import { useStaff } from "@/components/staff-context";
import { api, ApiError } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";

type Role = "admin" | "manager" | "waiter" | "kitchen";
type Member = { id: string; name: string; email: string; role: Role; isActive: boolean; isMe: boolean; createdAt: string };

const ROLE_LABEL: Record<Role, string> = { admin: "Admin", manager: "Manager", waiter: "Waiter", kitchen: "Kitchen" };
const ROLE_TONE: Record<Role, Tone> = { admin: "purple", manager: "blue", waiter: "green", kitchen: "amber" };
const ROLE_HELP: Record<Role, string> = {
  admin: "Everything, including other admins",
  manager: "Menu, tables, settings, staff, orders, floor and kitchen",
  waiter: "Floor: serve items, handle requests, cancel items",
  kitchen: "Kitchen display only",
};

export default function StaffPage() {
  const me = useStaff();
  const { data, error, refresh } = usePolling((signal) => api<{ staff: Member[] }>("/api/admin/staff", { signal }), 30000);
  const [editing, setEditing] = useState<Member | "new" | null>(null);
  const [resetting, setResetting] = useState<Member | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const roles: Role[] = me.role === "admin" ? ["admin", "manager", "waiter", "kitchen"] : ["manager", "waiter", "kitchen"];
  const canTouch = (m: Member) => !m.isMe && (m.role !== "admin" || me.role === "admin");

  async function toggleActive(m: Member) {
    const verb = m.isActive ? "Deactivate" : "Reactivate";
    if (m.isActive && !confirm(`${verb} ${m.name}? They will be signed out on their next action.`)) return;
    setBusy(m.id);
    setActionError(null);
    try {
      await api(`/api/admin/staff/${m.id}`, { method: "PATCH", body: { isActive: !m.isActive } });
      setNotice(`${m.name} ${m.isActive ? "deactivated" : "reactivated"}.`);
      await refresh();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Staff</h1>
          <p className="text-sm text-stone-500">Who can sign in to {me.hotelName}, and what they can do. Every change is recorded in the audit log.</p>
        </div>
        <Button onClick={() => setEditing("new")}>Add staff</Button>
      </div>
      {(error || actionError) && <Alert>{actionError ?? error?.message}</Alert>}
      {notice && <Alert tone="green">{notice}</Alert>}

      {!data ? (
        <p className="text-stone-500">Loading…</p>
      ) : data.staff.length === 0 ? (
        <EmptyState title="No staff yet" />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Staff accounts</caption>
            <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th scope="col" className="px-4 py-3">Name</th>
                <th scope="col" className="hidden px-4 py-3 sm:table-cell">Email</th>
                <th scope="col" className="px-4 py-3">Role</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3 text-right">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {data.staff.map((m) => (
                <tr key={m.id} className={m.isActive ? "" : "bg-stone-50 text-stone-500"}>
                  <td className="px-4 py-3 font-medium">
                    {m.name} {m.isMe && <span className="text-xs font-normal text-stone-500">(you)</span>}
                    <div className="text-xs font-normal text-stone-500 sm:hidden">{m.email}</div>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">{m.email}</td>
                  <td className="px-4 py-3">
                    <Badge tone={ROLE_TONE[m.role]}>{ROLE_LABEL[m.role]}</Badge>
                  </td>
                  <td className="px-4 py-3">{m.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Inactive</Badge>}</td>
                  <td className="px-4 py-3">
                    {m.isMe && (
                      <div className="flex justify-end">
                        <Button size="sm" variant="ghost" onClick={() => setResetting(m)}>
                          Change my password
                        </Button>
                      </div>
                    )}
                    {canTouch(m) && (
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setResetting(m)} aria-label={`Set a new password for ${m.name}`}>
                          Password
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busy === m.id}
                          onClick={() => toggleActive(m)}
                          aria-label={`${m.isActive ? "Deactivate" : "Reactivate"} ${m.name}`}
                        >
                          {m.isActive ? "Deactivate" : "Reactivate"}
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card className="p-4 text-sm text-stone-600">
        <h2 className="mb-2 font-semibold text-ink">Roles</h2>
        <ul className="space-y-1">
          {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
            <li key={r}>
              <Badge tone={ROLE_TONE[r]}>{ROLE_LABEL[r]}</Badge> <span className="ml-1">{ROLE_HELP[r]}</span>
            </li>
          ))}
        </ul>
      </Card>

      {editing && (
        <StaffForm
          member={editing === "new" ? null : editing}
          roles={roles}
          onClose={() => setEditing(null)}
          onSaved={async (msg) => {
            setEditing(null);
            setNotice(msg);
            await refresh();
          }}
        />
      )}
      {resetting && (
        <PasswordForm
          member={resetting}
          onClose={() => setResetting(null)}
          onSaved={() => {
            setNotice(resetting.isMe ? "Your password has been changed." : `New password set for ${resetting.name}. Share it with them privately.`);
            setResetting(null);
          }}
        />
      )}
    </div>
  );
}

function StaffForm({ member, roles, onClose, onSaved }: { member: Member | null; roles: Role[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [name, setName] = useState(member?.name ?? "");
  const [email, setEmail] = useState(member?.email ?? "");
  const [role, setRole] = useState<Role>(member?.role ?? "waiter");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (member) {
        await api(`/api/admin/staff/${member.id}`, { method: "PATCH", body: { name, role } });
        onSaved(`${name} updated.`);
      } else {
        const res = await api<{ existingAccount: boolean }>("/api/admin/staff", { body: { name, email, role, password } });
        onSaved(
          res.existingAccount
            ? `${email} already had an account (at another property), so they keep their existing password.`
            : `${name} added. Share the password with them privately.`,
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save");
      setSaving(false);
    }
  }

  return (
    <Modal title={member ? `Edit ${member.name}` : "Add staff member"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Name">
          <Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        {!member && (
          <Field label="Email (used to sign in)">
            <Input required type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </Field>
        )}
        <Field label="Role" hint={ROLE_HELP[role]}>
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        {!member && (
          <Field label="Temporary password" hint="At least 10 characters. Share it privately.">
            <Input required type="text" minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </Field>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {member ? "Save" : "Add"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordForm({ member, onClose, onSaved }: { member: Member; onClose: () => void; onSaved: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api(`/api/admin/staff/${member.id}/password`, { body: { password } });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not set the password");
      setSaving(false);
    }
  }

  return (
    <Modal title={`New password for ${member.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="New password" hint="At least 10 characters.">
          <Input required type="text" minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Set password
          </Button>
        </div>
      </form>
    </Modal>
  );
}
