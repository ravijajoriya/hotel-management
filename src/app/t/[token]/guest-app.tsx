"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Modal, Spinner } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";

export type GuestOptionValue = { id: string; label: string; priceDelta: string; isAvailable: boolean };
export type GuestOption = {
  id: string;
  name: string;
  type: "single" | "multi";
  required: boolean;
  minSelect: number;
  maxSelect: number;
  values: GuestOptionValue[];
};
export type GuestItem = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  price: string;
  currencyCode: string;
  isAvailable: boolean;
  allergens: string[];
  spiceLevels: string[];
  sweetnessLevels: string[];
  options: GuestOption[];
};
type Category = { id: string; name: string; items: GuestItem[] };
type SessionInfo = { table: { label: string }; hotel: { name: string; currencyCode: string } };

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; session: SessionInfo; categories: Category[]; currency: string };

export function GuestApp({ token }: { token: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [selected, setSelected] = useState<GuestItem | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await api("/api/guest/session", { body: { token } });
        const [session, menu] = await Promise.all([
          api<SessionInfo>("/api/guest/session"),
          api<{ currencyCode: string; categories: Category[] }>("/api/guest/menu"),
        ]);
        if (!cancelled) setState({ kind: "ready", session, categories: menu.categories, currency: menu.currencyCode });
      } catch (err) {
        if (!cancelled) setState({ kind: "error", message: err instanceof ApiError ? err.message : "Could not load the menu." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (state.kind === "loading") {
    return (
      <main className="flex flex-1 items-center justify-center gap-3 text-stone-500">
        <Spinner /> Loading menu…
      </main>
    );
  }
  if (state.kind === "error") {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-12">
        <h1 className="text-2xl font-semibold">We couldn&apos;t open the menu</h1>
        <div className="mt-4">
          <Alert>{state.message}</Alert>
        </div>
        <p className="mt-4 text-stone-600">Please ask any member of staff. They can take your order directly.</p>
      </main>
    );
  }

  const { session, categories, currency } = state;
  return (
    <div className="mx-auto w-full max-w-2xl flex-1 pb-24">
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="flex items-center justify-between px-4 pt-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-brand-600">{session.hotel.name}</p>
            <h1 className="text-lg font-semibold">Table {session.table.label}</h1>
          </div>
        </div>
        <nav className="flex gap-2 overflow-x-auto px-4 py-3" aria-label="Menu categories">
          {categories.map((c) => (
            <a
              key={c.id}
              href={`#cat-${c.id}`}
              className="whitespace-nowrap rounded-full border border-stone-300 bg-white px-4 py-2 text-sm font-medium hover:border-brand-500"
            >
              {c.name}
            </a>
          ))}
        </nav>
      </header>

      <main className="space-y-8 px-4 py-5">
        {categories.length === 0 && <p className="text-stone-500">The menu is not available right now. Please ask a member of staff.</p>}
        {categories.map((c) => (
          <section key={c.id} id={`cat-${c.id}`} className="scroll-mt-32" aria-labelledby={`h-${c.id}`}>
            <h2 id={`h-${c.id}`} className="mb-3 text-xl font-semibold">
              {c.name}
            </h2>
            <ul className="space-y-3">
              {c.items.map((item) => (
                <li key={item.id}>
                  <MenuItemCard item={item} currency={currency} onOpen={() => setSelected(item)} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>

      {selected && <ItemSheet item={selected} currency={currency} onClose={() => setSelected(null)} />}
    </div>
  );
}

function MenuItemCard({ item, currency, onOpen }: { item: GuestItem; currency: string; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      disabled={!item.isAvailable}
      className="flex w-full gap-3 rounded-2xl border border-stone-200 bg-white p-3 text-left shadow-sm transition hover:border-brand-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-stone-200"
    >
      {item.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- menu photos come from the hotel's own storage URLs
        <img src={item.imageUrl} alt="" className="h-20 w-20 flex-none rounded-xl object-cover" loading="lazy" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold">{item.name}</h3>
          <span className="whitespace-nowrap font-semibold tabular-nums">{formatMoney(item.price, currency)}</span>
        </div>
        {item.description && <p className="mt-0.5 line-clamp-2 text-sm text-stone-600">{item.description}</p>}
        <div className="mt-2 flex flex-wrap gap-1">
          {!item.isAvailable && <Badge tone="red">Unavailable</Badge>}
          {item.allergens.map((a) => (
            <Badge key={a} tone="amber">
              {a}
            </Badge>
          ))}
          {item.spiceLevels.length > 0 && <Badge>Spice level</Badge>}
          {item.options.length > 0 && <Badge>Customisable</Badge>}
        </div>
      </div>
    </button>
  );
}

/** Price for display only; the server recalculates every total. Works in minor units to avoid float drift. */
function previewPrice(item: GuestItem, chosen: Set<string>): number {
  const toMinor = (s: string) => Math.round(Number(s) * 100);
  let total = toMinor(item.price);
  for (const o of item.options) for (const v of o.values) if (chosen.has(v.id)) total += toMinor(v.priceDelta);
  return total / 100;
}

function ItemSheet({ item, currency, onClose }: { item: GuestItem; currency: string; onClose: () => void }) {
  const [chosen, setChosen] = useState<Set<string>>(() => {
    // Preselect the first available value of required single-choice options.
    const s = new Set<string>();
    for (const o of item.options) {
      if (o.required && o.type === "single") {
        const first = o.values.find((v) => v.isAvailable);
        if (first) s.add(first.id);
      }
    }
    return s;
  });
  const [spice, setSpice] = useState<string | null>(null);
  const [sweetness, setSweetness] = useState<string | null>(null);

  const toggle = (o: GuestOption, valueId: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (o.type === "single") {
        o.values.forEach((v) => next.delete(v.id));
        next.add(valueId);
      } else if (next.has(valueId)) {
        next.delete(valueId);
      } else {
        const count = o.values.filter((v) => next.has(v.id)).length;
        if (count < o.maxSelect) next.add(valueId);
      }
      return next;
    });

  const price = useMemo(() => previewPrice(item, chosen), [item, chosen]);

  return (
    <Modal
      title={item.name}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between">
          <span className="text-sm text-stone-500">Price</span>
          <span className="text-lg font-semibold tabular-nums">{formatMoney(price, currency)}</span>
        </div>
      }
    >
      {item.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.imageUrl} alt="" className="mb-4 h-48 w-full rounded-2xl object-cover" />
      )}
      {item.description && <p className="text-stone-600">{item.description}</p>}
      {item.allergens.length > 0 && (
        <p className="mt-3 text-sm">
          <span className="font-semibold">Contains:</span> {item.allergens.join(", ")}
        </p>
      )}

      <div className="mt-5 space-y-5">
        {item.options.map((o) => {
          const count = o.values.filter((v) => chosen.has(v.id)).length;
          const hint =
            o.type === "single" ? (o.required ? "Choose 1" : "Optional") : `Choose up to ${o.maxSelect}${o.minSelect ? `, at least ${o.minSelect}` : ""}`;
          return (
            <fieldset key={o.id}>
              <legend className="flex w-full items-center justify-between">
                <span className="font-semibold">{o.name}</span>
                <span className="text-xs text-stone-500">
                  {hint}
                  {o.required && <Badge className="ml-2">Required</Badge>}
                </span>
              </legend>
              <div className="mt-2 space-y-2">
                {o.values.map((v) => {
                  const checked = chosen.has(v.id);
                  const atMax = o.type === "multi" && !checked && count >= o.maxSelect;
                  return (
                    <label
                      key={v.id}
                      className={`flex min-h-12 items-center gap-3 rounded-xl border px-3 ${checked ? "border-brand-500 bg-brand-50" : "border-stone-200"} ${!v.isAvailable || atMax ? "opacity-50" : "cursor-pointer"}`}
                    >
                      <input
                        type={o.type === "single" ? "radio" : "checkbox"}
                        name={o.id}
                        className="h-5 w-5 accent-brand-600"
                        checked={checked}
                        disabled={!v.isAvailable || atMax}
                        onChange={() => toggle(o, v.id)}
                      />
                      <span className="flex-1">
                        {v.label}
                        {!v.isAvailable && <span className="ml-2 text-xs text-red-700">Unavailable</span>}
                      </span>
                      {Number(v.priceDelta) !== 0 && (
                        <span className="text-sm tabular-nums text-stone-600">+{formatMoney(v.priceDelta, currency)}</span>
                      )}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}

        {item.spiceLevels.length > 0 && <LevelPicker label="Spice level" levels={item.spiceLevels} value={spice} onChange={setSpice} />}
        {item.sweetnessLevels.length > 0 && (
          <LevelPicker label="Sweetness" levels={item.sweetnessLevels} value={sweetness} onChange={setSweetness} />
        )}
      </div>
    </Modal>
  );
}

function LevelPicker({
  label,
  levels,
  value,
  onChange,
}: {
  label: string;
  levels: string[];
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  return (
    <fieldset>
      <legend className="font-semibold">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {levels.map((l) => (
          <Button key={l} type="button" size="sm" variant={value === l ? "primary" : "secondary"} aria-pressed={value === l} onClick={() => onChange(value === l ? null : l)}>
            {l}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
