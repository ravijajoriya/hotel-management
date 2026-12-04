"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

type Settings = {
  name: string;
  timezone: string;
  currencyCode: string;
  taxRate: string;
  serviceFeeRate: string;
  pricesIncludeTax: boolean;
};

const toPercent = (rate: string) => String(+(Number(rate) * 100).toFixed(2));
const toRate = (pct: string) => (Number(pct || 0) / 100).toFixed(4);

export default function SettingsPage() {
  const [form, setForm] = useState<(Omit<Settings, "taxRate" | "serviceFeeRate"> & { taxPct: string; feePct: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ settings: Settings }>("/api/admin/settings")
      .then(({ settings: s }) => setForm({ ...s, taxPct: toPercent(s.taxRate), feePct: toPercent(s.serviceFeeRate) }))
      .catch((e) => setError(e.message));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api("/api/admin/settings", {
        method: "PATCH",
        body: {
          name: form.name,
          timezone: form.timezone,
          currencyCode: form.currencyCode,
          taxRate: toRate(form.taxPct),
          serviceFeeRate: toRate(form.feePct),
          pricesIncludeTax: form.pricesIncludeTax,
        },
      });
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (!form) return <p className="text-stone-500">{error ?? "Loading…"}</p>;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm({ ...form, [k]: v });

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Hotel settings</h1>
        <p className="text-sm text-stone-500">Tax and service charge apply to new orders. Existing orders keep the rates they were placed with.</p>
      </div>
      <Card className="p-5">
        <form onSubmit={save} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {saved && <Alert tone="green">Settings saved.</Alert>}
          <Field label="Hotel name">
            <Input required value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Time zone" hint="e.g. Asia/Kolkata">
              <Input required value={form.timezone} onChange={(e) => set("timezone", e.target.value)} />
            </Field>
            <Field label="Currency" hint="3-letter code, e.g. INR">
              <Input required maxLength={3} value={form.currencyCode} onChange={(e) => set("currencyCode", e.target.value.toUpperCase())} />
            </Field>
            <Field label="Tax %">
              <Input inputMode="decimal" value={form.taxPct} onChange={(e) => set("taxPct", e.target.value)} />
            </Field>
            <Field label="Service charge %">
              <Input inputMode="decimal" value={form.feePct} onChange={(e) => set("feePct", e.target.value)} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={form.pricesIncludeTax} onChange={(e) => set("pricesIncludeTax", e.target.checked)} />
            Menu prices already include tax
          </label>
          <Button type="submit" loading={saving}>
            Save settings
          </Button>
        </form>
      </Card>
    </div>
  );
}
