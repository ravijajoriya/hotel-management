/** Structured JSON logging to stdout/stderr, picked up by the host's log drain. */
export function logInfo(event: string, data: Record<string, unknown> = {}) {
  if (process.env.NODE_ENV === "test") return;
  console.log(JSON.stringify({ level: "info", event, time: new Date().toISOString(), ...data }));
}

/** Suspicious or unusual but handled: rate-limit hits, invalid QR scans, refused cross-site requests. */
export function logWarn(event: string, data: Record<string, unknown> = {}) {
  if (process.env.NODE_ENV === "test") return;
  console.warn(JSON.stringify({ level: "warn", event, time: new Date().toISOString(), ...data }));
}

export function logError(event: string, err: unknown, data: Record<string, unknown> = {}) {
  const error =
    err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : { value: String(err) };
  console.error(JSON.stringify({ level: "error", event, time: new Date().toISOString(), error, ...data }));
}
