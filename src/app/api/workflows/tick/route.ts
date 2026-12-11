import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { rateLimit, clientKey } from "@/lib/security/limiter";
import { logEvent } from "@/lib/security/log";
import { safeEqual } from "@/lib/security/signature";
import { serviceClient } from "@/lib/supabase/service";
import { runExecution, supabaseStore } from "@/lib/workflows";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const BUDGET_MS = 45_000;
const BATCH = 20;

/**
 * Scheduled worker: runs executions that are due (retry back-off finished, or a worker died and its lease expired)
 * and purges old operational rows. Authenticated by `Authorization: Bearer $CRON_SECRET` (Vercel Cron sends it automatically).
 */
async function tick(request: NextRequest) {
  const svc = serviceClient();
  const secret = process.env.CRON_SECRET;
  if (!svc || !secret || secret.length < 16) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });

  const rl = await rateLimit(svc, `tick:${clientKey(request.headers)}`, 30, 60);
  if ("error" in rl) return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503 });
  if (!rl.allowed) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } });

  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ") || !safeEqual(auth.slice(7), secret)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const started = Date.now();
  const { data: ids, error } = await svc.rpc("system_due_workflow_executions", { p_limit: BATCH });
  if (error) { logEvent("error", "tick_failed", { stage: "list" }); return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 }); }
  const summary: Record<string, number> = {};
  const store = supabaseStore(svc, { system: true });
  for (const id of (ids ?? []) as string[]) {
    if (Date.now() - started > BUDGET_MS) { summary.deferred = (summary.deferred ?? 0) + 1; continue; }
    try {
      const r = await runExecution(store, id, { worker: `tick-${randomUUID()}`, supabase: svc });
      summary[r.status] = (summary[r.status] ?? 0) + 1;
    } catch (e) { summary.error = (summary.error ?? 0) + 1; logEvent("error", "tick_run_failed", { execution: id, message: e instanceof Error ? e.message : "unknown" }); }
  }
  const { error: purgeErr } = await svc.rpc("system_purge_operational_data", { p_days: 30 });
  logEvent("info", "tick", { due: (ids ?? []).length, ...summary, purgeOk: !purgeErr, ms: Date.now() - started });
  return NextResponse.json({ ok: true, due: (ids ?? []).length, results: summary });
}
export const GET = tick;
export const POST = tick;
