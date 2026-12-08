import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "../env";
import { complete, ProviderError, ProviderUnavailable, type ChatRequest, type ChatResult } from "../agents/provider";
import { BudgetBlocked, costThb, estimateTokens, guard, projectedCost, type Tier } from "./budget";
import { loadBudget } from "./ledger";
import { modelFor } from "./models";

const hashOf = (...parts: string[]) => createHash("sha256").update(parts.join("\u0001")).digest("hex").slice(0, 32);

// Set when spending could not be written to the ledger. AI stays paused on this server instance until it restarts.
let ledgerBroken = false;
export const resetLedgerFlag = () => { ledgerBroken = false; };

export interface GuardedArgs {
  supabase: SupabaseClient; orgId: string; workspaceId: string; agentKey: string; tier: Tier;
  /** Plain chat is not essential and stops first when usage is high. */
  essential: boolean; /** 1 = owner → agent, 2 = CEO → specialist */ depth: number; refId?: string | null; req: ChatRequest;
}

/**
 * The only way application code may call the AI. Order: budget guard → provider → record usage.
 * Throws BudgetBlocked (nothing sent) or the provider's own errors.
 */
export async function guardedComplete(a: GuardedArgs): Promise<ChatResult & { costThb: number }> {
  const keys = serverEnv();
  if (!keys.anthropicKey) throw new ProviderUnavailable("AI is not connected yet. Add ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables (type Secret), then redeploy.");

  if (ledgerBroken) throw new BudgetBlocked("An earlier AI cost could not be saved, so AI is paused to protect the budget. Check the database update, then redeploy.", "budget_exhausted");

  const { settings, spend, unreadable } = await loadBudget(a.supabase, a.orgId);
  if (unreadable) throw new BudgetBlocked("The usage ledger could not be read, so AI is paused to protect the budget. Apply the latest database update and try again.", "budget_exhausted");

  const last = a.req.messages[a.req.messages.length - 1]?.content ?? "";
  const hash = hashOf(a.agentKey, a.workspaceId, a.req.system.slice(-200), last);
  const since = new Date(Date.now() - 2 * 60_000).toISOString();
  const { count } = await a.supabase.from("ai_usage").select("id", { count: "exact", head: true })
    .eq("org_id", a.orgId).eq("prompt_hash", hash).gte("created_at", since);
  spend.duplicatesRecent = count ?? 0;

  const maxTokens = a.req.maxTokens ?? 1800;
  const promptChars = a.req.system.length + a.req.messages.reduce((n, m) => n + m.content.length, 0);
  const projected = projectedCost(a.tier, promptChars, maxTokens, settings);
  const verdict = guard({ s: settings, spend, tier: a.tier, projected, essential: a.essential, depth: a.depth });
  if (!verdict.allow) throw new BudgetBlocked(verdict.message, verdict.code);

  const model = modelFor(a.tier);
  const promptText = () => a.req.system + a.req.messages.map((m) => m.content).join("");
  const record = async (usedModel: string, input: number, output: number, reported: boolean) => {
    const cost = costThb(a.tier, input, output, settings);
    const { error } = await a.supabase.rpc("record_ai_usage", {
      p_org: a.orgId, p_workspace: a.workspaceId, p_agent: a.agentKey, p_tier: a.tier, p_model: usedModel,
      p_in: input, p_out: output, p_cost: Number(cost.toFixed(4)), p_reported: reported, p_hash: hash, p_ref: a.refId ?? null,
    });
    if (error) { ledgerBroken = true; console.error("[ai usage] could not record usage", error.code); }   // never log prompts or keys
    return cost;
  };

  let res: ChatResult;
  try {
    res = await complete({ ...a.req, maxTokens }, { model });
  } catch (e) {
    // A failed answer can still be charged: record it, assuming the worst case where the provider sent no numbers.
    if (e instanceof ProviderError && e.billing) {
      const b = e.billing;
      await record(b.model, b.input ?? estimateTokens(promptText()), b.output ?? maxTokens, b.input !== undefined && b.output !== undefined);
    }
    throw e;
  }

  const reported = res.usage.input !== undefined && res.usage.output !== undefined;
  const cost = await record(res.model || model, res.usage.input ?? estimateTokens(promptText()), res.usage.output ?? estimateTokens(res.text), reported);
  return { ...res, costThb: cost };
}
