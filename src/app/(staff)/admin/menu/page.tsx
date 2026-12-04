"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { useStaff } from "@/components/staff-context";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { usePolling } from "@/lib/use-polling";

type OptionValue = { id?: string; label: string; priceDelta: string; isAvailable: boolean };
type Option = {
  id?: string;
  name: string;
  optionType: "single" | "multi";
  required: boolean;
  minSelect: number;
  maxSelect: number;
  values: OptionValue[];
};
type Item = {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePrice: string;
  isAvailable: boolean;
  isActive: boolean;
  allergens: string[];
  spiceLevels: string[];
  sweetnessLevels: string[];
  sortOrder: number;
  options: Option[];
};
type Category = { id: string; name: string; sortOrder: number; isActive: boolean };
type MenuData = { categories: Category[]; items: Item[] };

export default function MenuAdminPage() {
  const staff = useStaff();
  const { data, error, refresh } = usePolling((signal) => api<MenuData>("/api/admin/menu", { signal }), 30000);
  const [editingItem, setEditingItem] = useState<Item | { categoryId: string } | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | "new" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(item: Item, flags: Partial<Pick<Item, "isAvailable" | "isActive">>) {
    setBusy(item.id);
    setActionError(null);
    try {
      await api(`/api/admin/items/${item.id}`, { method: "PATCH", body: flags });
      await refresh();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Menu</h1>
          <p className="text-sm text-stone-500">
            Mark items sold out without deleting them. Editing prices never changes past orders.
          </p>
        </div>
        <Button variant="secondary" onClick={() => setEditingCategory("new")}>
          Add category
        </Button>
      </div>
      {(error || actionError) && <Alert>{actionError ?? error?.message}</Alert>}
      {!data ? (
        <p className="text-stone-500">Loading…</p>
      ) : data.categories.length === 0 ? (
        <EmptyState title="No categories yet">Add a category such as Starters, then add dishes to it.</EmptyState>
      ) : (
        data.categories.map((c) => {
          const items = data.items.filter((i) => i.categoryId === c.id);
          return (
            <section key={c.id} aria-labelledby={`cat-${c.id}`}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 id={`cat-${c.id}`} className="text-lg font-semibold">
                  {c.name}
                </h2>
                {!c.isActive && <Badge tone="red">Hidden</Badge>}
                <Button size="sm" variant="ghost" onClick={() => setEditingCategory(c)}>
                  Edit category
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditingItem({ categoryId: c.id })}>
                  + Add item
                </Button>
              </div>
              <Card className="divide-y divide-stone-100">
                {items.length === 0 && <p className="px-4 py-3 text-sm text-stone-500">No items in this category.</p>}
                {items.map((i) => (
                  <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={i.isActive ? "font-medium" : "font-medium text-stone-400 line-through"}>{i.name}</span>
                        {!i.isActive && <Badge tone="red">Removed</Badge>}
                        {i.isActive && !i.isAvailable && <Badge tone="amber">Sold out</Badge>}
                        {i.options.length > 0 && <Badge>{i.options.length} options</Badge>}
                      </div>
                      <p className="truncate text-sm text-stone-500">{i.description}</p>
                    </div>
                    <span className="w-24 text-right font-medium tabular-nums">{formatMoney(i.basePrice, staff.currencyCode)}</span>
                    <div className="flex gap-1">
                      {i.isActive && (
                        <Button size="sm" variant="secondary" loading={busy === i.id} onClick={() => toggle(i, { isAvailable: !i.isAvailable })}>
                          {i.isAvailable ? "Mark sold out" : "Back in stock"}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setEditingItem(i)}>
                        Edit
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            </section>
          );
        })
      )}

      {editingCategory && (
        <CategoryForm
          category={editingCategory === "new" ? null : editingCategory}
          onClose={() => setEditingCategory(null)}
          onSaved={async () => {
            setEditingCategory(null);
            await refresh();
          }}
        />
      )}
      {editingItem && data && (
        <ItemForm
          initial={editingItem}
          categories={data.categories}
          onClose={() => setEditingItem(null)}
          onSaved={async () => {
            setEditingItem(null);
            await refresh();
          }}
        />
      )}
    </div>
  );
}

function CategoryForm({ category, onClose, onSaved }: { category: Category | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? ""));
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = { name, isActive, ...(sortOrder !== "" && { sortOrder: Number(sortOrder) }) };
    try {
      if (category) await api(`/api/admin/categories/${category.id}`, { method: "PATCH", body });
      else await api("/api/admin/categories", { body });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Save failed");
      setSaving(false);
    }
  }

  return (
    <Modal title={category ? "Edit category" : "Add category"} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Name">
          <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Sort order" hint="Lower numbers appear first">
          <Input type="number" min={0} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          Visible to guests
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

const splitList = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function ItemForm({
  initial,
  categories,
  onClose,
  onSaved,
}: {
  initial: Item | { categoryId: string };
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const existing = "id" in initial ? initial : null;
  const [form, setForm] = useState({
    categoryId: initial.categoryId,
    name: existing?.name ?? "",
    description: existing?.description ?? "",
    imageUrl: existing?.imageUrl ?? "",
    basePrice: existing?.basePrice ?? "",
    isAvailable: existing?.isAvailable ?? true,
    isActive: existing?.isActive ?? true,
    allergens: existing?.allergens.join(", ") ?? "",
    spiceLevels: existing?.spiceLevels.join(", ") ?? "",
    sweetnessLevels: existing?.sweetnessLevels.join(", ") ?? "",
    sortOrder: String(existing?.sortOrder ?? 0),
  });
  const [options, setOptions] = useState<Option[]>(existing?.options ?? []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const updateOption = (idx: number, patch: Partial<Option>) =>
    setOptions((os) => os.map((o, i) => (i === idx ? { ...o, ...patch } : o)));
  const updateValue = (oi: number, vi: number, patch: Partial<OptionValue>) =>
    setOptions((os) => os.map((o, i) => (i === oi ? { ...o, values: o.values.map((v, j) => (j === vi ? { ...v, ...patch } : v)) } : o)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = {
      categoryId: form.categoryId,
      name: form.name,
      description: form.description || null,
      imageUrl: form.imageUrl || null,
      basePrice: form.basePrice,
      isAvailable: form.isAvailable,
      isActive: form.isActive,
      allergens: splitList(form.allergens),
      spiceLevels: splitList(form.spiceLevels),
      sweetnessLevels: splitList(form.sweetnessLevels),
      sortOrder: Number(form.sortOrder) || 0,
      options,
    };
    try {
      if (existing) await api(`/api/admin/items/${existing.id}`, { method: "PUT", body });
      else await api("/api/admin/items", { body });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Save failed");
      setSaving(false);
    }
  }

  return (
    <Modal
      title={existing ? `Edit ${existing.name}` : "Add menu item"}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="item-form" loading={saving}>
            Save item
          </Button>
        </div>
      }
    >
      <form id="item-form" onSubmit={save} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input required maxLength={120} value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Category">
            <Select value={form.categoryId} onChange={(e) => set("categoryId", e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Price" hint="Before tax, e.g. 320.00">
            <Input required inputMode="decimal" value={form.basePrice} onChange={(e) => set("basePrice", e.target.value)} />
          </Field>
          <Field label="Sort order">
            <Input type="number" min={0} value={form.sortOrder} onChange={(e) => set("sortOrder", e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <Textarea rows={2} maxLength={600} value={form.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <Field label="Photo URL" hint="Link to an image in your media storage">
          <Input type="url" value={form.imageUrl} onChange={(e) => set("imageUrl", e.target.value)} />
        </Field>
        <Field label="Allergens" hint="Comma separated, e.g. dairy, nuts, gluten">
          <Input value={form.allergens} onChange={(e) => set("allergens", e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Spice scale" hint="Comma separated; leave empty if not applicable">
            <Input placeholder="Mild, Medium, Hot" value={form.spiceLevels} onChange={(e) => set("spiceLevels", e.target.value)} />
          </Field>
          <Field label="Sweetness scale" hint="Comma separated; leave empty if not applicable">
            <Input placeholder="Less sweet, Regular" value={form.sweetnessLevels} onChange={(e) => set("sweetnessLevels", e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={form.isAvailable} onChange={(e) => set("isAvailable", e.target.checked)} />
            Available now
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={form.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            On the menu (untick to remove)
          </label>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">Options &amp; add-ons</legend>
          {options.map((o, oi) => (
            <div key={o.id ?? `new-${oi}`} className="space-y-3 rounded-xl border border-stone-200 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Option name">
                  <Input required value={o.name} onChange={(e) => updateOption(oi, { name: e.target.value })} />
                </Field>
                <Field label="Guest picks">
                  <Select
                    value={o.optionType}
                    onChange={(e) => {
                      const t = e.target.value as Option["optionType"];
                      updateOption(oi, { optionType: t, maxSelect: t === "single" ? 1 : Math.max(o.maxSelect, 2) });
                    }}
                  >
                    <option value="single">One choice</option>
                    <option value="multi">Several choices</option>
                  </Select>
                </Field>
              </div>
              <div className="flex flex-wrap items-end gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={o.required}
                    onChange={(e) => updateOption(oi, { required: e.target.checked, minSelect: e.target.checked ? Math.max(1, o.minSelect) : 0 })}
                  />
                  Required
                </label>
                {o.optionType === "multi" && (
                  <>
                    <Field label="Min">
                      <Input type="number" min={0} className="w-20" value={o.minSelect} onChange={(e) => updateOption(oi, { minSelect: Number(e.target.value) })} />
                    </Field>
                    <Field label="Max">
                      <Input type="number" min={1} className="w-20" value={o.maxSelect} onChange={(e) => updateOption(oi, { maxSelect: Number(e.target.value) })} />
                    </Field>
                  </>
                )}
                <Button type="button" size="sm" variant="ghost" className="ml-auto text-red-700" onClick={() => setOptions((os) => os.filter((_, i) => i !== oi))}>
                  Remove option
                </Button>
              </div>
              <div className="space-y-2">
                {o.values.map((v, vi) => (
                  <div key={v.id ?? `nv-${vi}`} className="flex flex-wrap items-center gap-2">
                    <Input aria-label="Choice" required className="min-w-0 flex-1" value={v.label} onChange={(e) => updateValue(oi, vi, { label: e.target.value })} />
                    <Input aria-label="Extra price" inputMode="decimal" className="w-24" value={v.priceDelta} onChange={(e) => updateValue(oi, vi, { priceDelta: e.target.value })} />
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={v.isAvailable} onChange={(e) => updateValue(oi, vi, { isAvailable: e.target.checked })} />
                      Available
                    </label>
                    <button
                      type="button"
                      className="rounded p-2 text-stone-500 hover:bg-stone-100"
                      aria-label={`Remove ${v.label || "choice"}`}
                      onClick={() => updateOption(oi, { values: o.values.filter((_, j) => j !== vi) })}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <Button type="button" size="sm" variant="secondary" onClick={() => updateOption(oi, { values: [...o.values, { label: "", priceDelta: "0", isAvailable: true }] })}>
                  + Add choice
                </Button>
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setOptions((os) => [
                ...os,
                { name: "", optionType: "single", required: false, minSelect: 0, maxSelect: 1, values: [{ label: "", priceDelta: "0", isAvailable: true }] },
              ])
            }
          >
            + Add option group
          </Button>
        </fieldset>
      </form>
    </Modal>
  );
}
