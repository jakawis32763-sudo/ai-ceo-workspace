import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayISO } from "../format";
import type { AgentTask, Brand, Workspace } from "../types";
import { AGENTS, getAgent, type AgentDef, type ApprovalKind } from "./registry";
import { canBeAssigned, clampAutonomy } from "./policy";
import { buildSystemPrompt, buildTaskMessage, type MemoryLine } from "./prompt";
import { ProviderError, ProviderUnavailable } from "./provider";
import { BudgetBlocked } from "../ai/budget";
import { tierFor } from "../ai/models";
import { guardedComplete } from "../ai/usage";
import { emitEvent } from "../workflows/events";

export type AgentState = { enabled: boolean; autonomy: number };

/** Owner settings merged over the registry defaults. */
export async function loadAgentStates(supabase: SupabaseClient, orgId: string): Promise<Map<string, AgentState>> {
  const { data } = await supabase.from("agent_settings").select("agent_key,enabled,autonomy").eq("org_id", orgId);
  const saved = new Map((data ?? []).map((r: { agent_key: string; enabled: boolean; autonomy: number }) => [r.agent_key, r]));
  return new Map(AGENTS.map((a) => {
    const s = saved.get(a.key);
    return [a.key, { enabled: s?.enabled ?? true, autonomy: clampAutonomy(s?.autonomy ?? a.defaultAutonomy) }];
  }));
}

const BRAND_COLS = "id,workspace_id,name,name_th,description,colors,fonts,tone_of_voice,target_audience,content_strategy,preferences";

/**
 * Everything an agent may see for one request: the workspace, optionally one brand, and the
 * owner-APPROVED memories of exactly that scope. No cross-brand or cross-workspace lookup.
 */
export async function loadScopeContext(supabase: SupabaseClient, workspace: Workspace, brandId: string | null) {
  let brand: Brand | null = null;
  if (brandId) {
    const { data } = await supabase.from("brands").select(BRAND_COLS).eq("id", brandId).eq("workspace_id", workspace.id).maybeSingle();
    brand = (data as Brand | null) ?? null;
    if (!brand) throw new Error("That brand does not belong to the chosen workspace.");
  }
  let q = supabase.from("memories").select("category,content").eq("workspace_id", workspace.id).eq("status", "approved")
    .order("created_at", { ascending: false }).limit(40);
  q = brand ? q.or(`brand_id.is.null,brand_id.eq.${brand.id}`) : q.is("brand_id", null);
  const { data: mem } = await q;
  return { brand, memories: (mem ?? []) as MemoryLine[] };
}

export function agentAllowed(agent: AgentDef, ws: Pick<Workspace, "kind">, state: AgentState | undefined): string | null {
  if (!state?.enabled) return `${agent.name} is switched off. Turn it on in AI Agent Team.`;
  if (!agent.kinds.includes(ws.kind)) return `${agent.name} cannot work in this workspace.`;
  return null;
}

export type ExecResult = { ok: true; approvalId: string | null } | { ok: false; error: string };

/**
 * Runs one queued task: claims it atomically, calls the AI, stores the result and, when the
 * agent's output needs the owner, opens an approval request. Nothing here publishes, sends or pays.
 */
export async function executeTask(
  supabase: SupabaseClient, taskId: string, orgId: string, workspaces: Map<string, Workspace>,
): Promise<ExecResult> {
  const { data: t } = await supabase.from("agent_tasks").select("*").eq("id", taskId).maybeSingle();
  const task = t as AgentTask | null;
  if (!task) return { ok: false, error: "Task not found." };
  if (task.status !== "queued") return { ok: false, error: "This task is not waiting to run." };

  const ws = workspaces.get(task.workspace_id);
  const agent = getAgent(task.agent_key);
  if (!ws || !agent) return { ok: false, error: "Unknown workspace or agent." };
  const states = await loadAgentStates(supabase, orgId);
  const state = states.get(agent.key);
  const blocked = agentAllowed(agent, ws, state);
  if (blocked) return { ok: false, error: blocked };
  if (!canBeAssigned(state!.autonomy)) return { ok: false, error: `${agent.name} is set to level 1 and cannot take tasks. Raise its autonomy first.` };

  // earlier tasks in the plan must be finished first
  const { data: earlier } = await supabase.from("agent_tasks").select("title,agent_key,result,status,position")
    .eq("plan_id", task.plan_id).lt("position", task.position).order("position");
  const rows = (earlier ?? []) as { title: string; agent_key: string; result: string | null; status: string }[];
  if (rows.some((r) => r.status !== "succeeded" && r.status !== "cancelled")) {
    return { ok: false, error: "Run the earlier tasks in this plan first." };
  }

  // claim: only one runner can flip queued → running
  const { data: claimed } = await supabase.from("agent_tasks")
    .update({ status: "running", started_at: new Date().toISOString(), error: null }).eq("id", task.id).eq("status", "queued").select("id");
  if (!claimed?.length) return { ok: false, error: "This task is already running." };

  try {
    const scope = await loadScopeContext(supabase, ws, task.brand_id);
    const system = buildSystemPrompt({ agent, workspace: ws, brand: scope.brand, memories: scope.memories, today: todayISO() });
    // depth 2 = CEO plan → specialist task; tasks never create further tasks, so chains cannot grow
    const res = await guardedComplete({
      supabase, orgId, workspaceId: ws.id, agentKey: agent.key, tier: tierFor(agent), essential: true, depth: 2, refId: task.id,
      req: { system, messages: [{ role: "user", content: buildTaskMessage(task, rows) }] },
    });
    await supabase.from("agent_tasks").update({
      status: "succeeded", result: res.text, provider: res.provider, model: res.model, finished_at: new Date().toISOString(),
    }).eq("id", task.id);

    let approvalId: string | null = null;
    if (task.approval_kind) {
      // a re-run after "request revision" continues the earlier request's history
      const { data: prev } = await supabase.from("approval_requests").select("id,revision_no").eq("task_id", task.id)
        .eq("status", "revision_requested").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const { data: ap } = await supabase.from("approval_requests").insert({
        revision_of: prev?.id ?? null, revision_no: prev ? Math.min(Number(prev.revision_no) + 1, 20) : 1,
        workspace_id: task.workspace_id, brand_id: task.brand_id, task_id: task.id, kind: task.approval_kind as ApprovalKind,
        title: task.title, summary: res.text.slice(0, 600), requested_by_agent: agent.key,
        payload: { agent: agent.key, result: res.text, instruction: task.instruction },
      }).select("id").single();
      approvalId = ap?.id ?? null;
      if (ap) await emitEvent(supabase, { kind: "approval_requested", workspaceId: task.workspace_id, eventId: ap.id, payload: { id: ap.id, kind: task.approval_kind, title: task.title } });
    }
    return { ok: true, approvalId };
  } catch (e) {
    const expected = e instanceof ProviderUnavailable || e instanceof ProviderError || e instanceof BudgetBlocked;
    const msg = expected ? (e as Error).message : e instanceof Error ? e.message : "Unexpected error.";
    if (!expected) console.error("[agent task]", e);
    // No AI connection or a stopped budget is not the task's fault: put it back in the queue, unchanged.
    const requeue = e instanceof ProviderUnavailable || e instanceof BudgetBlocked;
    await supabase.from("agent_tasks").update({
      status: requeue ? "queued" : "failed", error: requeue ? null : msg, finished_at: new Date().toISOString(),
    }).eq("id", task.id);
    return { ok: false, error: msg };
  }
}
