// Public Supabase settings only. Secret keys (service role, AI providers) are
// read exclusively in server code via serverEnv() and never shipped to the browser.
export const publicEnv = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
};

export const isSupabaseConfigured = () =>
  publicEnv.supabaseUrl.startsWith("http") && publicEnv.supabaseAnonKey.length > 20;

const num = (v: string | undefined): number | null => { const n = Number(v); return v && Number.isFinite(n) && n > 0 ? n : null; };

export function serverEnv() {
  if (typeof window !== "undefined") throw new Error("serverEnv() called in the browser");
  return {
    openaiKey: process.env.OPENAI_API_KEY ?? null,
    anthropicKey: process.env.ANTHROPIC_API_KEY ?? null,
  };
}

/** Optional defaults for the AI budget; the owner's saved settings in the database take priority. */
export function budgetEnv() {
  if (typeof window !== "undefined") throw new Error("budgetEnv() called in the browser");
  return {
    monthly: num(process.env.AI_MONTHLY_BUDGET_THB), reserve: num(process.env.AI_RESERVE_BUDGET_THB),
    daily: num(process.env.AI_DAILY_BUDGET_THB), maxRequestsPerDay: num(process.env.AI_MAX_REQUESTS_PER_DAY),
    maxDepth: num(process.env.AI_MAX_AGENT_DEPTH), usdThb: num(process.env.AI_USD_THB),
  };
}
