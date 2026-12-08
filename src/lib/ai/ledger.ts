import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { monthRange, todayISO } from "../format";
import { budgetEnv } from "../env";
import { DEFAULT_SETTINGS, type BudgetSettings, type Spend, type Tier } from "./budget";

type SettingsRow = {
  monthly_budget_thb: number; general_budget_thb: number; advanced_budget_thb: number; reserve_thb: number; daily_budget_thb: number | null;
  max_requests_per_day: number; max_agent_depth: number; usd_thb: number;
  price_light_in_usd: number; price_light_out_usd: number; price_adv_in_usd: number; price_adv_out_usd: number;
  warn_pct: number; restrict_pct: number;
};
export type UsageRow = {
  id: number; workspace_id: string | null; agent_key: string | null; tier: Tier; model: string;
  input_tokens: number; output_tokens: number; cost_thb: number; usage_reported: boolean; created_at: string;
};

/** Settings priority: the owner's saved row, then environment values, then built-in defaults. */
export function fromRow(r: SettingsRow | null): BudgetSettings {
  const e = budgetEnv();
  const base: BudgetSettings = {
    ...DEFAULT_SETTINGS,
    monthly: e.monthly ?? DEFAULT_SETTINGS.monthly, reserve: e.reserve ?? DEFAULT_SETTINGS.reserve,
    daily: e.daily ?? DEFAULT_SETTINGS.daily, maxRequestsPerDay: e.maxRequestsPerDay ?? DEFAULT_SETTINGS.maxRequestsPerDay,
    maxDepth: e.maxDepth ?? DEFAULT_SETTINGS.maxDepth, usdThb: e.usdThb ?? DEFAULT_SETTINGS.usdThb,
  };
  // keep tier caps inside the (possibly lowered) monthly limit
  if (!r) return { ...base, general: Math.min(base.general, base.monthly), advanced: Math.min(base.advanced, Math.max(0, base.monthly - Math.min(base.general, base.monthly))) };
  return {
    monthly: Number(r.monthly_budget_thb), general: Number(r.general_budget_thb), advanced: Number(r.advanced_budget_thb),
    reserve: Number(r.reserve_thb), daily: r.daily_budget_thb === null ? null : Number(r.daily_budget_thb),
    maxRequestsPerDay: r.max_requests_per_day, maxDepth: r.max_agent_depth, usdThb: Number(r.usd_thb),
    prices: { light: { in: Number(r.price_light_in_usd), out: Number(r.price_light_out_usd) }, advanced: { in: Number(r.price_adv_in_usd), out: Number(r.price_adv_out_usd) } },
    warnPct: r.warn_pct, restrictPct: r.restrict_pct,
  };
}

export function summarize(rows: Pick<UsageRow, "tier" | "cost_thb" | "created_at">[], today: string): Spend {
  const dayStart = Date.parse(`${today}T00:00:00+07:00`);
  const s: Spend = { month: 0, monthByTier: { light: 0, advanced: 0 }, today: 0, requestsToday: 0, duplicatesRecent: 0 };
  for (const r of rows) {
    const c = Number(r.cost_thb);
    s.month += c; s.monthByTier[r.tier] += c;
    if (Date.parse(r.created_at) >= dayStart) { s.today += c; s.requestsToday += 1; }
  }
  return s;
}

export async function loadBudget(supabase: SupabaseClient, orgId: string, today = todayISO()) {
  const monthStart = `${monthRange(today).start}T00:00:00+07:00`;
  const [{ data: row }, { data: usage, error }] = await Promise.all([
    supabase.from("ai_budget_settings").select("*").eq("org_id", orgId).maybeSingle(),
    supabase.from("ai_usage").select("id,workspace_id,agent_key,tier,model,input_tokens,output_tokens,cost_thb,usage_reported,created_at")
      .eq("org_id", orgId).gte("created_at", monthStart).order("created_at", { ascending: false }).limit(5000),
  ]);
  const settings = fromRow(row as SettingsRow | null);
  const rows = (usage ?? []) as UsageRow[];
  // If the usage table cannot be read, fail closed rather than spending blind.
  return { settings, rows, spend: summarize(rows, today), saved: !!row, unreadable: !!error };
}

