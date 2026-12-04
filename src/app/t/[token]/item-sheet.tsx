"use client";

import { useMemo, useState } from "react";
import { Badge, Button, Modal, Textarea } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import type { CartLine, GuestItem, GuestOption } from "./types";

const NOTE_LIMIT = 200;
const MAX_QTY = 20;

/** Display-only price in minor units (the server recalculates every total). */
function previewUnitPrice(item: GuestItem, chosen: Set<string>): number {
  const toMinor = (s: string) => Math.round(Number(s) * 100);
  let total = toMinor(item.price);
  for (const o of item.options) for (const v of o.values) if (chosen.has(v.id)) total += toMinor(v.priceDelta);
  return total / 100;
}

function missingChoices(item: GuestItem, chosen: Set<string>): string[] {
  return item.options
    .filter((o) => {
      const min = o.required ? Math.max(1, o.minSelect) : o.minSelect;
      return o.values.filter((v) => chosen.has(v.id)).length < min;
    })
    .map((o) => o.name);
}

export function ItemSheet({
  item,
  currency,
  onClose,
  onAdd,
}: {
  item: GuestItem;
  currency: string;
  onClose: () => void;
  onAdd: (line: Omit<CartLine, "key">) => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => {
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
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");

  const toggle = (o: GuestOption, valueId: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (o.type === "single") {
        if (next.has(valueId) && !o.required) {
          next.delete(valueId);
          return next;
        }
        o.values.forEach((v) => next.delete(v.id));
        next.add(valueId);
      } else if (next.has(valueId)) {
        next.delete(valueId);
      } else if (o.values.filter((v) => next.has(v.id)).length < o.maxSelect) {
        next.add(valueId);
      }
      return next;
    });

  const unit = useMemo(() => previewUnitPrice(item, chosen), [item, chosen]);
  const missing = missingChoices(item, chosen);

  function add() {
    const optionValueIds: string[] = [];
    const optionLabels: string[] = [];
    for (const o of item.options) {
      for (const v of o.values) {
        if (chosen.has(v.id)) {
          optionValueIds.push(v.id);
          optionLabels.push(v.label);
        }
      }
    }
    onAdd({
      menuItemId: item.id,
      name: item.name,
      quantity,
      optionValueIds,
      optionLabels,
      spiceLevel: spice,
      sweetnessLevel: sweetness,
      note: note.trim() || null,
      previewUnitPrice: unit,
    });
  }

  return (
    <Modal
      title={item.name}
      onClose={onClose}
      footer={
        <div className="space-y-3">
          {missing.length > 0 && <p className="text-sm text-amber-800">Please choose: {missing.join(", ")}</p>}
          <div className="flex items-center gap-3">
            <div className="flex items-center rounded-xl border border-stone-300" role="group" aria-label="Quantity">
              <button
                type="button"
                className="h-12 w-12 text-xl disabled:text-stone-300"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={quantity <= 1}
                aria-label="Decrease quantity"
              >
                −
              </button>
              <span className="w-8 text-center text-lg font-semibold tabular-nums" aria-live="polite">
                {quantity}
              </span>
              <button
                type="button"
                className="h-12 w-12 text-xl disabled:text-stone-300"
                onClick={() => setQuantity((q) => Math.min(MAX_QTY, q + 1))}
                disabled={quantity >= MAX_QTY}
                aria-label="Increase quantity"
              >
                +
              </button>
            </div>
            <Button size="lg" className="flex-1" disabled={missing.length > 0} onClick={add}>
              Add · {formatMoney(unit * quantity, currency)}
            </Button>
          </div>
        </div>
      }
    >
      {item.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- menu photos come from the hotel's own storage URLs
        <img src={item.imageUrl} alt="" className="mb-4 h-48 w-full rounded-2xl object-cover" />
      )}
      {item.description && <p className="text-stone-600">{item.description}</p>}
      {item.allergens.length > 0 && (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Allergens:</span> {item.allergens.join(", ")}
        </p>
      )}

      <div className="mt-5 space-y-5">
        {item.options.map((o) => {
          const count = o.values.filter((v) => chosen.has(v.id)).length;
          const hint =
            o.type === "single"
              ? o.required
                ? "Choose 1"
                : "Optional"
              : `Choose up to ${o.maxSelect}${o.minSelect ? `, at least ${o.minSelect}` : ""}`;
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
                        onClick={() => o.type === "single" && checked && !o.required && toggle(o, v.id)}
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

        <label className="block">
          <span className="font-semibold">Note for the kitchen</span>
          <span className="ml-2 text-xs text-stone-500">Optional</span>
          <Textarea
            className="mt-2"
            rows={2}
            maxLength={NOTE_LIMIT}
            placeholder="e.g. no onions"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <span className="mt-1 block text-right text-xs text-stone-500">
            {note.length}/{NOTE_LIMIT}
          </span>
        </label>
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
      <legend className="font-semibold">
        {label} <span className="ml-1 text-xs font-normal text-stone-500">Optional</span>
      </legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {levels.map((l) => (
          <Button
            key={l}
            type="button"
            size="sm"
            variant={value === l ? "primary" : "secondary"}
            aria-pressed={value === l}
            onClick={() => onChange(value === l ? null : l)}
          >
            {l}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
