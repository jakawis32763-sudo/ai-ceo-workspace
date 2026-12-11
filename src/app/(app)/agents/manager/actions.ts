"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { getAgent } from "@/lib/agents/registry";
import { clampAutonomy } from "@/lib/agents/policy";
import { TOOL_KEYS } from "@/lib/agents/orchestration/tool-defs";
import { runAgent } from "@/lib/agents/orchestration/run-agent";
import type { AgentSettingsRow } from "@/lib/agents/orchestration/config";
import type { FormState } from "@/lib/validation";

const optInt = (lo: number, hi: number) =>
  z.string().trim().transform((v) => (v === "" ? null : Number(v))).pipe(z.number().int().min(lo).max(hi).nullable());

const configSchema = z.object({
  agent_key: z.string().min(2).max(60),
  instructions_extra: z.string().max(1500),
  model_tier: z.enum(["", "light", "advanced"]),
  max_runs_per_day: optInt(1, 500),
  max_output_tokens: optInt(200, 4000),
});

/** Owner-only. Every field is validated; unknown tool names and foreign workspace ids are dropped, never stored. */
export async function saveAgentConfig(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, org, isOwner, workspaces } = await getAppContext();
  if (!isOwner) return { message: "Only the owner can change agent settings." };
  const parsed = configSchema.safeParse({
    agent_key: String(fd.get("agent_key") ?? ""), instructions_extra: String(fd.get("instructions_extra") ?? "").trim(),
    model_tier: String(fd.get("model_tier") ?? ""), max_runs_per_day: String(fd.get("max_runs_per_day") ?? ""),
    max_output_tokens: String(fd.get("max_output_tokens") ?? ""),
  });
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? "Check the values and try again." };
  const d = parsed.data;
  const agent = getAgent(d.agent_key);
  if (!agent) return { message: "Unknown agent." };

  const tools = fd.getAll("tools").map(String).filter((t) => TOOL_KEYS.includes(t));
  const eligible = workspaces.filter((w) => agent.kinds.includes(w.kind));
  const picked = eligible.filter((w) => fd.get(`ws_${w.id}`) === "on").map((w) => w.id);
  const allowed = picked.length === eligible.length ? null : picked;       // all ticked = unrestricted
  if (allowed && allowed.length === 0) return { message: "Pick at least one workspace, or switch the agent off instead." };

  const { error } = await supabase.from("agent_settings").upsert({
    org_id: org.id, agent_key: agent.key, enabled: fd.get("enabled") === "on", autonomy: clampAutonomy(fd.get("autonomy")),
    instructions_extra: d.instructions_extra || null, model_tier: d.model_tier || null, tools,
    allowed_workspaces: allowed, max_runs_per_day: d.max_runs_per_day, max_output_tokens: d.max_output_tokens,
    require_approval: fd.get("require_approval") === "on",
  }, { onConflict: "org_id,agent_key" });
  if (error) return dbError(error);
  revalidatePath("/agents"); revalidatePath("/agents/manager");
  return { ok: true, message: "Saved." };
}

/** A tracked, permission-checked run started by the owner. The result appears in the run list. */
export async function runAgentTest(_: FormState, fd: FormData): Promise<FormState> {
  const ctx = await getAppContext();
  const agent = getAgent(String(fd.get("agent_key") ?? ""));
  const workspace = ctx.wsById.get(String(fd.get("workspace_id") ?? ""));
  const instruction = String(fd.get("instruction") ?? "").trim();
  if (!agent || !workspace) return { message: "Unknown agent or workspace." };
  if (!instruction) return { message: "Write what the agent should do." };
  const { data: settings } = await ctx.supabase.from("agent_settings").select("*").eq("org_id", ctx.org.id).eq("agent_key", agent.key).maybeSingle();
  const out = await runAgent({
    supabase: ctx.supabase, orgId: ctx.org.id, workspace, agent, settings: (settings ?? null) as AgentSettingsRow | null,
    instruction, source: "manual", brandId: String(fd.get("brand_id") ?? "") || null,
  });
  revalidatePath("/agents/manager"); revalidatePath("/approvals");
  switch (out.status) {
    case "succeeded": return { ok: true, message: "Done. The output is in the run list below." };
    case "awaiting_approval": return { ok: true, message: "Done. The output is waiting in the Approval Center; nothing is released until you approve it." };
    case "denied": return { message: out.error };
    case "rejected": return { message: out.error };
    case "failed": return { message: out.error };
  }
}
