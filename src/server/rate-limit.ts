import { AppError } from "./errors";
import { logWarn } from "./log";

/**
 * Fixed-window, in-memory rate limiter. Good enough for a single app instance; for
 * multiple instances swap the Map for Redis/Upstash with the same interface.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 10_000) sweep(now);
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    // Log once per window, so a flood doesn't flood the logs too. The key carries the client IP.
    if (bucket.count === limit + 1) logWarn("rate_limited", { key, limit, windowMs });
    throw new AppError(429, "RATE_LIMITED", "Too many requests. Please wait a moment and try again.", {
      retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
    });
  }
}

function sweep(now: number) {
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}

export function resetRateLimits() {
  buckets.clear();
}
