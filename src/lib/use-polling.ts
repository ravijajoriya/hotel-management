"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Poll a loader on an interval (live-update fallback for the first release). Pauses while
 * the tab is hidden and refetches immediately when it becomes visible again.
 */
export function usePolling<T>(loader: (signal: AbortSignal) => Promise<T>, intervalMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  useEffect(() => {
    loaderRef.current = loader;
  });

  const controllerRef = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const next = await loaderRef.current(controller.signal);
      if (!controller.signal.aborted) {
        setData(next);
        setError(null);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError(err as Error);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => {
        if (document.visibilityState === "visible") void refresh();
      }, intervalMs);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      controllerRef.current?.abort();
    };
  }, [intervalMs, refresh]);

  return { data, error, loading, refresh, setData };
}
