"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Modal, Spinner, Textarea } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { randomId } from "./random-id";
import type { CartLine, GuestOrder, Quote } from "./types";

const ORDER_NOTE_LIMIT = 300;

const toQuoteLines = (lines: CartLine[]) =>
  lines.map((l) => ({
    menuItemId: l.menuItemId,
    quantity: l.quantity,
    optionValueIds: l.optionValueIds,
    spiceLevel: l.spiceLevel,
    sweetnessLevel: l.sweetnessLevel,
    note: l.note,
  }));

export function CartSheet({
  lines,
  tableLabel,
  onQuantity,
  onRemove,
  onClose,
  onPlaced,
}: {
  lines: CartLine[];
  tableLabel: string;
  onQuantity: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
  onClose: () => void;
  onPlaced: (order: GuestOrder) => void;
}) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [guestNote, setGuestNote] = useState("");
  const [placing, setPlacing] = useState(false);
  // One key per submission attempt: retries of the same cart reuse it, so a double tap or a
  // network retry can never create two orders. It resets whenever the cart changes.
  const attemptKey = useRef<string | null>(null);
  const cartSignature = JSON.stringify(toQuoteLines(lines)) + guestNote;
  useEffect(() => {
    attemptKey.current = null;
  }, [cartSignature]);

  const refreshQuote = useCallback(async (signal?: AbortSignal) => {
    if (lines.length === 0) return;
    try {
      const q = await api<Quote>("/api/guest/orders/quote", { body: { lines: toQuoteLines(lines) }, signal });
      setQuote(q);
      setQuoteError(null);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setQuoteError(err instanceof ApiError ? err.message : "Could not check your order");
    }
  }, [lines]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-price on every cart change
    void refreshQuote(controller.signal);
    return () => controller.abort();
  }, [refreshQuote]);

  async function placeOrder() {
    if (!quote) return;
    attemptKey.current ??= randomId();
    setPlacing(true);
    setNotice(null);
    try {
      const { order } = await api<{ order: GuestOrder }>("/api/guest/orders", {
        body: {
          idempotencyKey: attemptKey.current,
          lines: toQuoteLines(lines),
          guestNote: guestNote.trim() || null,
          expectedTotal: quote.total,
        },
      });
      attemptKey.current = null;
      onPlaced(order);
    } catch (err) {
      if (err instanceof ApiError && (err.code === "PRICE_CHANGED" || err.code === "CART_INVALID")) {
        setQuote(err.details as Quote);
        attemptKey.current = null;
        setNotice(
          err.code === "PRICE_CHANGED"
            ? "Prices changed since you opened your order. Please check the new total and place the order again."
            : "Some items can't be ordered right now. Remove or change them to continue.",
        );
      } else {
        // Network errors keep the same key, so tapping again safely retries the same order.
        setNotice(err instanceof ApiError ? err.message : "Could not place your order. Please try again.");
      }
    } finally {
      setPlacing(false);
    }
  }

  const currency = quote?.currencyCode ?? "INR";
  const quoteMatchesCart = quote && quote.lines.length === lines.length;

  return (
    <Modal
      title={`Your order · Table ${tableLabel}`}
      onClose={onClose}
      footer={
        lines.length > 0 && (
          <Button
            size="lg"
            className="w-full"
            onClick={placeOrder}
            loading={placing}
            disabled={!quoteMatchesCart || !quote.valid}
          >
            {quote ? `Place order · ${formatMoney(quote.total, currency)}` : "Checking prices…"}
          </Button>
        )
      }
    >
      {lines.length === 0 ? (
        <p className="py-8 text-center text-stone-500">Your order is empty. Add something from the menu.</p>
      ) : (
        <div className="space-y-4">
          {notice && <Alert tone="amber">{notice}</Alert>}
          {quoteError && <Alert>{quoteError}</Alert>}
          <ul className="divide-y divide-stone-100">
            {lines.map((line, i) => {
              const q = quoteMatchesCart ? quote.lines[i] : undefined;
              const details = [...line.optionLabels, line.spiceLevel, line.sweetnessLevel].filter(Boolean).join(" · ");
              return (
                <li key={line.key} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{line.name}</p>
                      {details && <p className="text-sm text-stone-500">{details}</p>}
                      {line.note && <p className="text-sm italic text-stone-500">“{line.note}”</p>}
                    </div>
                    <span className="whitespace-nowrap font-medium tabular-nums">
                      {q ? formatMoney(q.lineTotal, currency) : <Spinner className="h-4 w-4" />}
                    </span>
                  </div>
                  {q?.problems.map((p) => (
                    <p key={p.code} className="mt-1 text-sm font-medium text-red-700">
                      {p.message}
                    </p>
                  ))}
                  <div className="mt-2 flex items-center gap-2">
                    <div className="flex items-center rounded-lg border border-stone-300" role="group" aria-label={`Quantity of ${line.name}`}>
                      <button className="h-10 w-10" onClick={() => onQuantity(line.key, line.quantity - 1)} aria-label="Decrease">
                        −
                      </button>
                      <span className="w-6 text-center tabular-nums">{line.quantity}</span>
                      <button
                        className="h-10 w-10 disabled:text-stone-300"
                        onClick={() => onQuantity(line.key, line.quantity + 1)}
                        disabled={line.quantity >= 20}
                        aria-label="Increase"
                      >
                        +
                      </button>
                    </div>
                    <button className="ml-auto rounded-lg px-3 py-2 text-sm text-red-700 hover:bg-red-50" onClick={() => onRemove(line.key)}>
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <label className="block">
            <span className="text-sm font-semibold">Note for this order</span>
            <Textarea
              className="mt-1"
              rows={2}
              maxLength={ORDER_NOTE_LIMIT}
              placeholder="Anything the staff should know?"
              value={guestNote}
              onChange={(e) => setGuestNote(e.target.value)}
            />
          </label>

          {quote && quoteMatchesCart && (
            <dl className="space-y-1 rounded-xl bg-stone-50 p-3 text-sm">
              <Row label="Subtotal" value={formatMoney(quote.subtotal, currency)} />
              {Number(quote.serviceFee) > 0 && <Row label="Service charge" value={formatMoney(quote.serviceFee, currency)} />}
              {Number(quote.tax) > 0 && (
                <Row label={quote.pricesIncludeTax ? "Includes tax" : "Tax"} value={formatMoney(quote.tax, currency)} />
              )}
              <Row label="Total" value={formatMoney(quote.total, currency)} strong />
            </dl>
          )}
          <p className="text-xs text-stone-500">
            Once placed, items go straight to the kitchen. To change or cancel an item afterwards, please ask a waiter.
          </p>
        </div>
      )}
    </Modal>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "border-t border-stone-200 pt-2 text-base font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
