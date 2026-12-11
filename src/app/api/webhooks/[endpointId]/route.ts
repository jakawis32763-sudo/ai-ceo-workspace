import { after, NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { processWebhook } from "@/lib/integrations/webhook";
import { rateLimit } from "@/lib/security/limiter";
import { logEvent } from "@/lib/security/log";
import { serviceClient } from "@/lib/supabase/service";
import { runExecution, supabaseStore } from "@/lib/workflows";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest, ctx: { params: Promise<{ endpointId: string }> }) {
  const svc = serviceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  const { endpointId } = await ctx.params;
  const rawBody = await request.text();

  const result = await processWebhook({
    masterSecret: process.env.WEBHOOK_MASTER_SECRET,
    nowSeconds: () => Math.floor(Date.now() / 1000),
    limit: (b, l, w) => rateLimit(svc, b, l, w),
    getEndpoint: async (id) => {
      const { data } = await svc.rpc("system_get_endpoint", { p_endpoint: id });
      const row = Array.isArray(data) ? data[0] : data;
      return row ?? null;
    },
    enqueue: async (a) => {
      const { data, error } = await svc.rpc("system_enqueue_workflow_execution", {
        p_workflow: a.workflowId, p_trigger_kind: "webhook", p_idempotency_key: a.key, p_input: a.input, p_trigger: null, p_timeout_ms: 600_000,
      });
      if (error) throw new Error(error.message);
      const row = Array.isArray(data) ? data[0] : data;
      return { executionId: row.execution_id as string, created: row.created as boolean };
    },
    record: async (a) => { await svc.rpc("system_record_delivery", { p_endpoint: a.endpointId, p_outcome: a.outcome, p_event: a.eventId, p_detail: a.detail, p_bytes: a.bytes, p_execution: a.executionId }); },
  }, { endpointId, headers: request.headers, rawBody });

  logEvent(result.status >= 500 ? "error" : result.status >= 400 ? "warn" : "info", "webhook", { endpoint: endpointId, status: result.status, error: result.body.error });
  if (result.created && result.executionId) {
    const id = result.executionId;
    after(async () => {
      try { await runExecution(supabaseStore(svc, { system: true }), id, { worker: `webhook-${randomUUID()}`, supabase: svc }); }
      catch (e) { logEvent("error", "webhook_run_failed", { execution: id, message: e instanceof Error ? e.message : "unknown" }); }
    });
  }
  return NextResponse.json(result.body, { status: result.status, headers: result.headers });
}

// Anything but POST is refused explicitly.
export async function GET() { return NextResponse.json({ ok: false, error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } }); }
