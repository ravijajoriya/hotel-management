import { db } from "@/server/db";
import { logError } from "@/server/log";

/** Liveness + database check for uptime monitoring. Returns no internal details. */
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({ status: "ok", time: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logError("health_check_failed", err);
    return Response.json({ status: "error" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
