import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { scheduleSchema } from "./schedule";
import { MAX_DEFINITION_BYTES, parseDefinition, type WorkflowDefinition } from "./schema";
import type { JsonObject, TriggerKind } from "./types";

/** Triggers that M1 can dispatch from an in-app event. schedule is dispatched by the tick route; webhook by /api/webhooks. */
export const EVENT_TRIGGER_KINDS = [
  "project_created", "task_created", "task_completed", "task_overdue", "approval_requested", "approval_completed",
] as const satisfies readonly TriggerKind[];
export type EventKind = (typeof EVENT_TRIGGER_KINDS)[number];

export const triggerConfig = z.strictObject({
  /** All listed payload fields must equal these values (flat equality only; no code). */
  filter: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  /** schedule triggers only */
  schedule: scheduleSchema.optional(),
});

const MAX_INPUT_BYTES = 64 * 1024;
const inputOk = (v: unknown) => JSON.stringify(v ?? {}).length <= MAX_INPUT_BYTES;

export function matchesTrigger(config: unknown, payload: JsonObject): boolean {
  const parsed = triggerConfig.safeParse(config ?? {});
  if (!parsed.success) return false;                         // a malformed trigger never fires
  return Object.entries(parsed.data.filter ?? {}).every(([k, v]) => Object.prototype.hasOwnProperty.call(payload, k) && payload[k] === v);
}

export type Enqueued = { executionId: string; created: boolean };

async function enqueue(supabase: SupabaseClient, a: {
  workflowId: string; kind: string; key: string; input: JsonObject; triggerId?: string; timeoutMs?: number; system?: boolean;
}): Promise<Enqueued> {
  // The user-facing function checks auth.uid(); a service-role caller (tick worker) has none and must use the system one.
  const { data, error } = await supabase.rpc(a.system ? "system_enqueue_workflow_execution" : "enqueue_workflow_execution", {
    p_workflow: a.workflowId, p_trigger_kind: a.kind, p_idempotency_key: a.key,
    p_input: a.input, p_trigger: a.triggerId ?? null, p_timeout_ms: a.timeoutMs ?? 600_000,
  });
  if (error) throw new Error(`could not queue workflow: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  return { executionId: row.execution_id as string, created: row.created as boolean };
}

/** Manual run. The caller supplies the key (e.g. a hidden form field), so a double click or a retry never runs twice. */
export async function startManualExecution(supabase: SupabaseClient, workflowId: string,
  o: { idempotencyKey: string; input?: JsonObject }): Promise<Enqueued> {
  if (!o.idempotencyKey || o.idempotencyKey.length > 150) throw new Error("an idempotency key (1-150 chars) is required");
  if (!inputOk(o.input)) throw new Error("input is too large");
  return enqueue(supabase, { workflowId, kind: "manual", key: `manual:${o.idempotencyKey}`, input: o.input ?? {} });
}

/** Fan an application event out to every enabled, matching trigger of ACTIVE workflows in that workspace. */
export async function fireEvent(supabase: SupabaseClient, e: {
  kind: EventKind; workspaceId: string; eventId: string; payload: JsonObject; system?: boolean;
}): Promise<Enqueued[]> {
  if (!EVENT_TRIGGER_KINDS.includes(e.kind)) throw new Error(`"${e.kind}" is not an event trigger`);
  if (!inputOk(e.payload)) throw new Error("event payload is too large");
  const { data, error } = await supabase.from("workflow_triggers")
    .select("id,workflow_id,config,workflows!inner(status,deleted_at)")
    .eq("workspace_id", e.workspaceId).eq("kind", e.kind).eq("enabled", true)
    .eq("workflows.status", "active").is("workflows.deleted_at", null);
  if (error) throw new Error(`could not read triggers: ${error.message}`);
  const out: Enqueued[] = [];
  for (const t of (data ?? []) as { id: string; workflow_id: string; config: unknown }[]) {
    if (!matchesTrigger(t.config, e.payload)) continue;
    out.push(await enqueue(supabase, {
      workflowId: t.workflow_id, kind: e.kind, key: `event:${e.kind}:${e.eventId}:${t.id}`,
      input: { event: e.payload }, triggerId: t.id, system: e.system,
    }));
  }
  return out;
}

/** Validate, then store as a new immutable version (optionally activating the workflow). */
export async function publishVersion(supabase: SupabaseClient, workflowId: string, raw: unknown, activate = false):
  Promise<{ ok: true; version: number } | { ok: false; errors: string[] }> {
  if (JSON.stringify(raw ?? null).length > MAX_DEFINITION_BYTES) return { ok: false, errors: ["definition is too large"] };
  const parsed = parseDefinition(raw);
  if (!parsed.ok) return parsed;
  const definition: WorkflowDefinition = parsed.definition;     // normalised, defaults filled in
  const { data, error } = await supabase.rpc("publish_workflow_version", {
    p_workflow: workflowId, p_definition: definition, p_activate: activate,
  });
  if (error) return { ok: false, errors: [error.message] };
  const row = Array.isArray(data) ? data[0] : data;
  return { ok: true, version: row.version as number };
}
