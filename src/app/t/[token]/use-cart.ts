"use client";

import { useCallback, useEffect, useState } from "react";
import { randomId } from "./random-id";
import type { CartLine } from "./types";

/** Cart kept in localStorage per table link, so a refresh doesn't lose it. */
export function useCart(token: string) {
  const storageKey = `hq-cart:${token.slice(0, 16)}`;
  const [lines, setLines] = useState<CartLine[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate from storage after mount
      if (raw) setLines(JSON.parse(raw));
    } catch {
      /* ignore corrupt storage */
    }
    setLoaded(true);
  }, [storageKey]);

  useEffect(() => {
    if (loaded) localStorage.setItem(storageKey, JSON.stringify(lines));
  }, [lines, loaded, storageKey]);

  const add = useCallback((line: Omit<CartLine, "key">) => {
    setLines((ls) => [...ls, { ...line, key: randomId() }]);
  }, []);
  const setQuantity = useCallback((key: string, quantity: number) => {
    setLines((ls) => (quantity <= 0 ? ls.filter((l) => l.key !== key) : ls.map((l) => (l.key === key ? { ...l, quantity } : l))));
  }, []);
  const remove = useCallback((key: string) => setLines((ls) => ls.filter((l) => l.key !== key)), []);
  const clear = useCallback(() => setLines([]), []);

  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const previewTotal = lines.reduce((t, l) => t + Math.round(l.previewUnitPrice * 100) * l.quantity, 0) / 100;
  return { lines, add, setQuantity, remove, clear, count, previewTotal };
}
