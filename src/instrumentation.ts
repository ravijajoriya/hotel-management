import type { Instrumentation } from "next";

/** Runs once when a server instance starts: fail fast on missing or weak configuration. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const problems: string[] = [];
  if (!process.env.DATABASE_URL) problems.push("DATABASE_URL is not set");
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) problems.push("SESSION_SECRET must be at least 32 characters");
  if (process.env.NODE_ENV === "production" && !process.env.APP_URL) problems.push("APP_URL is not set (QR links would point at the wrong host)");
  if (problems.length) {
    const { logError } = await import("./server/log");
    logError("config_invalid", new Error(problems.join("; ")));
    if (process.env.NODE_ENV === "production") throw new Error(`Invalid configuration: ${problems.join("; ")}`);
  }
}

/**
 * Every uncaught server error (pages, layouts, route handlers that throw past route())
 * is written as one structured JSON line, which the host's log drain / alerting picks up.
 * Swap or extend this with Sentry etc. without touching application code.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const { logError } = await import("./server/log");
  const e = err as Error & { digest?: string };
  logError("request_error", e, {
    digest: e.digest,
    method: request.method,
    path: request.path.split("?")[0].replace(/^\/t\/[^/]+/, "/t/[token]"), // never log guest QR tokens
    routePath: context.routePath,
    routeType: context.routeType,
    routerKind: context.routerKind,
  });
};
