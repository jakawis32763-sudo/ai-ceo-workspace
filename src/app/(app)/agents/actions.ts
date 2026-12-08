"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { chatSchema, formToObject, planRequestSchema, zodErrors, type FormState } from "@/lib/validation";
import { ORCHESTRATOR_KEY, agentsForKind, getAgent } from "@/lib/agents/registry";
import { canChat, canPlan, canRunPlan, canBeAssigned, clampAutonomy } from "@/lib/agents/policy";
import { buildPlannerPrompt, buildSystemPrompt, parsePlan } from "@/lib/agents/prompt";
import { ProviderError, ProviderUnavailable } from "@/lib/agents/provider";
import { BudgetBlocked } from "@/lib/ai/budget";
import { tierFor } from "@/lib/ai/models";
import { guardedComplete } from "@/lib/ai/usage";
import { agentAllowed, executeTask, loadAgentStates, loadScopeContext } from "@/lib/agents/service";
import { todayISO } from "@/lib/format";

const aiMessage = (e: unknown): string => {
  if (e instanceof ProviderUnavailable || e instanceof ProviderError || e instanceof BudgetBlocked) return e.message;
  console.error("[agents]", e);
  return e instanceof Error ? e.message : "Something went wrong. Please try again.";
};

export async function saveAgentSetting(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, org, isOwner } = await getAppContext();
  if (!isOwner) return { message: "Only the owner can change agent settings." };
  const key = String(fd.get("agent_key") ?? "");
  if (!getAgent(key)) return { message: "Unknown agent." };
  const { error } = await supabase.from("agent_settings").upsert({
    org_id: org.id, agent_key: key, enabled: fd.get("enabled") === "on", autonomy: clampAutonomy(fd.get("autonomy")),
  }, { onConflict: "org_id,agent_key" });
  if (error) return dbError(error);
  revalidatePath("/agents");
  return { ok: true, message: "Saved." };
}

export async function sendMessage(_: FormState, fd: FormData): Promise<FormState> {
  const ctx = await getAppContext();
  const parsed = chatSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const d = parsed.data;
  const agent = getAgent(d.agent_key);
  const ws = ctx.wsById.get(d.workspace_id);
  if (!agent || !ws) return { message: "Unknown agent or workspace." };
  const states = await loadAgentStates(ctx.supabase, ctx.org.id);
  const state = states.get(agent.key)!;
  const blocked = agentAllowed(agent, ws, state);
  if (blocked) return { message: blocked };
  if (!canChat(state.autonomy)) return { message: "This agent is switched off." };

  let convId = d.conversation_id ?? null;
  let brandId = d.brand_id ?? null;
  let history: { role: "user" | "assistant"; content: string }[] = [];
  if (convId) {
    const { data: conv } = await ctx.supabase.from("conversations").select("id,workspace_id,brand_id,agent_key").eq("id", convId).maybeSingle();
    if (!conv || conv.workspace_id !== ws.id || conv.agent_key !== agent.key) return { message: "Conversation not found." };
    brandId = conv.brand_id;
    const { data: msgs } = await ctx.supabase.from("messages").select("role,content").eq("conversation_id", convId).order("id", { ascending: false }).limit(12);
    history = ((msgs ?? []) as typeof history).reverse();
  }

  let reply;
  try {
    const scope = await loadScopeContext(ctx.supabase, ws, brandId);
    const system = buildSystemPrompt({ agent, workspace: ws, brand: scope.brand, memories: scope.memories, today: todayISO() });
    reply = await guardedComplete({
      supabase: ctx.supabase, orgId: ctx.org.id, workspaceId: ws.id, agentKey: agent.key, tier: tierFor(agent),
      essential: false, depth: 1, req: { system, messages: [...history, { role: "user", content: d.message }] },
    });
  } catch (e) {
    return { message: aiMessage(e) };
  }

  if (!convId) {
    const { data: c, error } = await ctx.supabase.from("conversations")
      .insert({ workspace_id: ws.id, brand_id: brandId, agent_key: agent.key, title: d.message.slice(0, 60) }).select("id").single();
    if (error || !c) return dbError(error);
    convId = c.id as string;
  }
  const { error: mErr } = await ctx.supabase.from("messages").insert([
    { conversation_id: convId, workspace_id: ws.id, role: "user", content: d.message },
    { conversation_id: convId, workspace_id: ws.id, role: "assistant", content: reply.text, provider: reply.provider, model: reply.model, usage: reply.usage },
  ]);
  if (mErr) return dbError(mErr);
  await ctx.supabase.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
  revalidatePath(`/agents/${agent.key}`);
  redirect(`/agents/${agent.key}?c=${convId}`);
}

export async function requestPlan(_: FormState, fd: FormData): Promise<FormState> {
  const ctx = await getAppContext();
  const parsed = planRequestSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const d = parsed.data;
  const ws = ctx.wsById.get(d.workspace_id);
  const orch = getAgent(ORCHESTRATOR_KEY)!;
  if (!ws) return { message: "Choose a workspace." };
  const states = await loadAgentStates(ctx.supabase, ctx.org.id);
  const blocked = agentAllowed(orch, ws, states.get(orch.key));
  if (blocked) return { message: blocked };
  if (!canPlan(states.get(orch.key)!.autonomy)) return { message: "Set the CEO Orchestrator to level 3 or higher so it may plan and delegate." };

  const roster = agentsForKind(ws.kind).filter((a) => {
    const s = states.get(a.key);
    return s?.enabled && canBeAssigned(s.autonomy);
  });
  if (roster.filter((a) => a.key !== ORCHESTRATOR_KEY).length === 0) return { message: "No agents are available in this workspace. Turn some on in AI Agent Team." };

  let plan;
  try {
    const scope = await loadScopeContext(ctx.supabase, ws, d.brand_id ?? null);
    const base = buildSystemPrompt({ agent: orch, workspace: ws, brand: scope.brand, memories: scope.memories, today: todayISO() });
    const res = await guardedComplete({
      supabase: ctx.supabase, orgId: ctx.org.id, workspaceId: ws.id, agentKey: orch.key, tier: "light",
      essential: true, depth: 1, req: { system: buildPlannerPrompt(roster, base), messages: [{ role: "user", content: d.request }], maxTokens: 1500 },
    });
    plan = parsePlan(res.text, new Set(roster.map((a) => a.key)));
  } catch (e) {
    return { message: aiMessage(e) };
  }
  if (!plan) return { message: "The AI's plan could not be read. Please try again or describe the request differently." };

  const planId = randomUUID();
  const { error } = await ctx.supabase.from("agent_tasks").insert(plan.tasks.map((t, i) => ({
    workspace_id: ws.id, brand_id: d.brand_id ?? null, plan_id: planId, position: i,
    agent_key: t.agent_key, title: t.title, instruction: t.instruction, approval_kind: t.approval_kind, status: "proposed",
  })));
  if (error) return dbError(error);
  revalidatePath("/agents/tasks");
  redirect("/agents/tasks");
}

async function planTasksUpdate(planId: string, from: string[], to: string): Promise<FormState> {
  const { supabase } = await getAppContext();
  const { data, error } = await supabase.from("agent_tasks").update({ status: to }).eq("plan_id", planId).in("status", from).select("id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Nothing to change — the plan may have already moved on." };
  revalidatePath("/agents/tasks");
  return { ok: true };
}

export async function approvePlan(_: FormState, fd: FormData): Promise<FormState> {
  return planTasksUpdate(String(fd.get("plan_id")), ["proposed"], "queued");
}
export async function cancelPlan(_: FormState, fd: FormData): Promise<FormState> {
  return planTasksUpdate(String(fd.get("plan_id")), ["proposed", "queued", "failed"], "cancelled");
}

export async function retryTask(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = String(fd.get("task_id"));
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  // failed tasks, or tasks stuck "running" for over 10 minutes (e.g. the server timed out)
  const { data, error } = await supabase.from("agent_tasks").update({ status: "queued", error: null })
    .eq("id", id).or(`status.eq.failed,and(status.eq.running,started_at.lt.${stale})`).select("id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "This task cannot be retried right now." };
  revalidatePath("/agents/tasks");
  return { ok: true };
}

export async function runTask(_: FormState, fd: FormData): Promise<FormState> {
  const ctx = await getAppContext();
  const r = await executeTask(ctx.supabase, String(fd.get("task_id")), ctx.org.id, ctx.wsById);
  revalidatePath("/agents/tasks");
  revalidatePath("/approvals");
  return r.ok ? { ok: true, message: r.approvalId ? "Done. Sent to the Approval Center." : "Done." } : { message: r.error };
}

export async function runPlan(_: FormState, fd: FormData): Promise<FormState> {
  const ctx = await getAppContext();
  const states = await loadAgentStates(ctx.supabase, ctx.org.id);
  if (!canRunPlan(states.get(ORCHESTRATOR_KEY)!.autonomy)) return { message: "Running a whole plan needs the CEO Orchestrator at level 4. You can run tasks one by one." };
  const { data } = await ctx.supabase.from("agent_tasks").select("id").eq("plan_id", String(fd.get("plan_id"))).eq("status", "queued").order("position");
  let done = 0;
  for (const t of data ?? []) {
    const r = await executeTask(ctx.supabase, t.id as string, ctx.org.id, ctx.wsById);
    if (!r.ok) { revalidatePath("/agents/tasks"); return { message: `Stopped after ${done} task(s): ${r.error}` }; }
    done++;
  }
  revalidatePath("/agents/tasks");
  revalidatePath("/approvals");
  return { ok: true, message: `${done} task(s) finished.` };
}
