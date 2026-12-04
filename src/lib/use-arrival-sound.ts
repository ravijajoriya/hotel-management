"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Beep when an id we haven't seen before shows up (new ticket, new service request).
 * Browsers only allow audio after a user gesture, so it starts off and is enabled by a tap.
 */
export function useArrivalSound(ids: string[] | undefined) {
  const [enabled, setEnabled] = useState(false);
  const ctx = useRef<AudioContext | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const key = ids?.join(",");

  useEffect(() => {
    if (key === undefined) return;
    const current = new Set(key ? key.split(",") : []);
    const fresh = seen.current ? [...current].some((id) => !seen.current!.has(id)) : false;
    seen.current = current;
    if (!fresh || !enabled || !ctx.current) return;
    const c = ctx.current;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.2, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.6);
    osc.connect(gain).connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + 0.6);
  }, [key, enabled]);

  return {
    enabled,
    toggle: () => {
      ctx.current ??= new AudioContext();
      void ctx.current.resume();
      setEnabled((e) => !e);
    },
  };
}
