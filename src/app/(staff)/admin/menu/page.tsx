"use client";

import { useState } from "react";
import { ChevronDownIcon, FilterIcon, PencilIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { Alert, Badge, Button, EmptyState, Field, Input, Modal, Select, Textarea } from "@/components/ui";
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
type Availability = "all" | "available" | "sold_out" | "removed";

const AVAILABILITY: { value: Availability; label: string }[] = [
  { value: "all", label: "All items" },
  { value: "available", label: "Available" },
  { value: "sold_out", label: "Sold out" },
  { value: "removed", label: "Removed" },
];

function matchesAvailability(i: Item, a: Availability) {
  if (a === "available") return i.isActive && i.isAvailable;
  if (a === "sold_out") return i.isActive && !i.isAvailable;
  if (a === "removed") return !i.isActive;
  return true;
}

const sectionId = (categoryId: string) => `category-${categoryId}`;
const control =
  "h-11 w-full appearance-none rounded-xl border border-stone-300 bg-white/80 text-[15px] text-ink sm:text-base shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export default function MenuAdminPage() {
  const staff = useStaff();
  const { data, error, refresh } = usePolling((signal) => api<MenuData>("/api/admin/menu", { signal }), 30000);
  const [editingItem, setEditingItem] = useState<Item | { categoryId: string } | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | "new" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [availability, setAvailability] = useState<Availability>("all");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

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

  const q = search.trim().toLowerCase();
  const filtering = q !== "" || categoryFilter !== "" || availability !== "all";
  const visibleItems = (c: Category) =>
    (data?.items ?? []).filter(
      (i) => i.categoryId === c.id && matchesAvailability(i, availability) && (!q || `${i.name} ${i.description ?? ""}`.toLowerCase().includes(q)),
    );
  const sections = (data?.categories ?? [])
    .filter((c) => !categoryFilter || c.id === categoryFilter)
    .map((c) => ({ category: c, items: visibleItems(c) }))
    .filter((s) => !filtering || s.items.length > 0);
  const shownCount = sections.reduce((n, s) => n + s.items.length, 0);
  const currentCategory = activeCategory ?? data?.categories[0]?.id ?? null;

  function jumpTo(c: Category) {
    setActiveCategory(c.id);
    // If a filter would hide the section, show everything again first.
    if (categoryFilter && categoryFilter !== c.id) setCategoryFilter("");
    requestAnimationFrame(() => {
      const el = document.getElementById(sectionId(c.id));
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
      el?.focus({ preventScroll: true });
    });
  }

  function clearFilters() {
    setSearch("");
    setCategoryFilter("");
    setAvailability("all");
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-ink lg:text-[32px]">Menu</h1>
          <p className="mt-1 text-stone-600">Mark items sold out without deleting them. Editing prices never changes past orders.</p>
        </div>
        <Button onClick={() => setEditingCategory("new")} className="bg-forest-800 hover:bg-forest-900">
          <PlusIcon size={20} /> Add category
        </Button>
      </div>
      {(error || actionError) && <Alert>{actionError ?? error?.message}</Alert>}

      {!data ? (
        <p className="text-stone-500">Loading…</p>
      ) : data.categories.length === 0 ? (
        <EmptyState title="No categories yet">Add a category such as Starters, then add dishes to it.</EmptyState>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[13.5rem_minmax(0,1fr)]">
          {/* Category index: jumps to the category's section below. Sticky beside the list on desktop. */}
          <nav aria-label="Menu categories" className="rounded-2xl border border-sand bg-white/60 p-2 lg:sticky lg:top-24">
            <ul className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
              {data.categories.map((c) => {
                const count = data.items.filter((i) => i.categoryId === c.id && i.isActive).length;
                const active = c.id === currentCategory;
                return (
                  <li key={c.id}>
                    <a
                      href={`#${sectionId(c.id)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        jumpTo(c);
                      }}
                      aria-current={active ? "true" : undefined}
                      className={`flex min-h-10 items-center justify-between gap-3 rounded-xl border-l-4 px-3 text-[17px] transition-colors lg:min-h-11 ${
                        active ? "border-forest-700 bg-brand-50 font-semibold text-ink" : "border-transparent text-ink hover:bg-cream-dark"
                      }`}
                    >
                      <span className={c.isActive ? "" : "text-stone-500"}>
                        {c.name}
                        {!c.isActive && <span className="sr-only"> (hidden from guests)</span>}
                      </span>
                      <span className="min-w-7 rounded-md bg-stone-200/70 px-1.5 py-0.5 text-center text-sm font-semibold tabular-nums text-stone-700">
                        {count}
                        <span className="sr-only"> items</span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="min-w-0 space-y-4">
            <div className="flex flex-col gap-3 md:flex-row">
              <label className="relative block min-w-0 flex-1">
                <span className="sr-only">Search menu items</span>
                <SearchIcon size={19} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-stone-600" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search menu items (e.g. biryani, soup…)"
                  className={`${control} pl-11 pr-4 placeholder:text-stone-500`}
                />
              </label>
              <div className="grid grid-cols-2 gap-3 md:flex md:flex-none">
                <label className="relative block md:w-48">
                  <span className="sr-only">Category</span>
                  <FilterIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-forest-900" />
                  <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className={`${control} pl-10 pr-9`}>
                    <option value="">All categories</option>
                    {data.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDownIcon size={17} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-forest-900" />
                </label>
                <label className="relative block md:w-36">
                  <span className="sr-only">Availability</span>
                  <select value={availability} onChange={(e) => setAvailability(e.target.value as Availability)} className={`${control} pl-4 pr-9`}>
                    {AVAILABILITY.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDownIcon size={17} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-forest-900" />
                </label>
              </div>
            </div>

            <p className="sr-only" aria-live="polite">
              {filtering ? `${shownCount} matching item${shownCount === 1 ? "" : "s"}` : ""}
            </p>

            {sections.length === 0 ? (
              <EmptyState title="No menu items match">
                <Button size="sm" variant="secondary" onClick={clearFilters} className="mt-2">
                  Clear search and filters
                </Button>
              </EmptyState>
            ) : (
              sections.map(({ category: c, items }) => (
                <section
                  key={c.id}
                  id={sectionId(c.id)}
                  tabIndex={-1}
                  aria-labelledby={`${sectionId(c.id)}-h`}
                  className="scroll-mt-24 overflow-hidden rounded-2xl border border-sand bg-white/75 shadow-[0_1px_3px_rgba(22,33,43,0.05)] outline-none"
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 bg-cream-dark px-4 py-1.5">
                    <h2 id={`${sectionId(c.id)}-h`} className="text-lg font-semibold text-ink">
                      {c.name} <span className="font-normal tabular-nums">({items.length})</span>
                    </h2>
                    {!c.isActive && <Badge tone="red">Hidden from guests</Badge>}
                    <span className="hidden h-5 w-px bg-stone-300 sm:block" aria-hidden="true" />
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingCategory(c)}
                        aria-label={`Edit category ${c.name}`}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-[15px] font-medium text-ink hover:bg-white/70"
                      >
                        <PencilIcon size={16} /> Edit category
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingItem({ categoryId: c.id })}
                        aria-label={`Add item to ${c.name}`}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-[15px] font-medium text-ink hover:bg-white/70"
                      >
                        <PlusIcon size={17} /> Add item
                      </button>
                    </div>
                  </div>
                  <ul className="divide-y divide-sand/80">
                    {items.length === 0 && <li className="px-4 py-3 text-sm text-stone-500">No items in this category.</li>}
                    {items.map((i) => (
                      <li key={i.id} className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`text-base font-semibold leading-snug ${i.isActive ? "text-ink" : "text-stone-400 line-through"}`}>{i.name}</span>
                            {!i.isActive && <Badge tone="red">Removed</Badge>}
                            {i.isActive && !i.isAvailable && <Badge tone="amber">Sold out</Badge>}
                            {i.options.length > 0 && (
                              <Badge>
                                {i.options.length} option{i.options.length === 1 ? "" : "s"}
                              </Badge>
                            )}
                          </div>
                          {i.description && <p className="line-clamp-2 text-[13px] leading-snug text-stone-600">{i.description}</p>}
                        </div>
                        <div className="flex items-center gap-3 sm:flex-none">
                          <span className="mr-auto text-base font-semibold tabular-nums text-ink sm:mr-2 sm:w-24 sm:text-right">
                            {formatMoney(i.basePrice, staff.currencyCode)}
                          </span>
                          {i.isActive && (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={busy === i.id}
                              onClick={() => toggle(i, { isAvailable: !i.isAvailable })}
                              aria-label={`${i.isAvailable ? "Mark sold out" : "Back in stock"}: ${i.name}`}
                              className="min-h-8! w-32 whitespace-nowrap"
                            >
                              {i.isAvailable ? "Mark sold out" : "Back in stock"}
                            </Button>
                          )}
                          <span className="hidden h-6 w-px bg-sand sm:block" aria-hidden="true" />
                          <button
                            type="button"
                            onClick={() => setEditingItem(i)}
                            aria-label={`Edit ${i.name}`}
                            className="min-h-8 rounded-lg px-3 font-semibold text-forest-800 hover:bg-brand-50 hover:underline"
                          >
                            Edit
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>
        </div>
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
