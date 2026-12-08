// Pure budget rules (no I/O) so they can be unit-tested. The server wrapper is src/lib/ai/usage.ts.
export type Tier = "light" | "advanced";

export interface BudgetSettings {
  monthly: number;          // normal operating limit (THB)
  general: number;          // cap for light-model spend
  advanced: number;         // cap for advanced-model spend
  reserve: number;          // never spent by the app, shown for information
  daily: number | null;     // optional daily cap (THB)
  maxRequestsPerDay: number;
  maxDepth: number;         // CEO → specialist = 2
  usdThb: number;           // exchange rate for estimates
  prices: Record<Tier, { in: number; out: number }>;   // USD per million tokens
  warnPct: number;
  restrictPct: number;
}

export const DEFAULT_SETTINGS: BudgetSettings = {
  monthly: 250, general: 150, advanced: 100, reserve: 50, daily: 30, maxRequestsPerDay: 60, maxDepth: 2, usdThb: 36,
  prices: { light: { in: 0.1, out: 0.5 }, advanced: { in: 2, out: 10 } }, warnPct: 70, restrictPct: 85,
};

export interface Spend {
  month: number; monthByTier: Record<Tier, number>; today: number; requestsToday: number; duplicatesRecent: number;
}
export const EMPTY_SPEND: Spend = { month: 0, monthByTier: { light: 0, advanced: 0 }, today: 0, requestsToday: 0, duplicatesRecent: 0 };

export class BudgetBlocked extends Error {
  constructor(message: string, public code: BlockCode) { super(message); }
}
export type BlockCode = "depth" | "duplicate" | "daily_requests" | "budget_exhausted" | "would_exceed" | "tier_cap" | "restricted" | "daily_budget";

/** THB cost of one request from provider-reported (or estimated) tokens. */
export function costThb(tier: Tier, inputTokens: number, outputTokens: number, s: BudgetSettings): number {
  const p = s.prices[tier];
  return ((inputTokens * p.in + outputTokens * p.out) / 1_000_000) * s.usdThb;
}

/** Conservative token estimate (Thai text is token-heavy): 1 token per 2 characters. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 2);

/** Worst-case cost before sending: the whole prompt plus the maximum allowed answer. */
export function projectedCost(tier: Tier, promptChars: number, maxOutputTokens: number, s: BudgetSettings): number {
  return costThb(tier, estimateTokens("x".repeat(Math.min(promptChars, 400_000))), maxOutputTokens, s);
}

export type GuardResult =
  | { allow: true; level: "ok" | "warn"; pct: number; message?: string }
  | { allow: false; code: BlockCode; pct: number; message: string };

const thb = (n: number) => `${n.toFixed(2)} THB`;

/**
 * Applies the owner's rules in a fixed order. Never raises a limit by itself.
 * essential=false requests (plain chat) are the first to stop when usage is high.
 */
export function guard(i: { s: BudgetSettings; spend: Spend; tier: Tier; projected: number; essential: boolean; depth: number }): GuardResult {
  const { s, spend, tier, projected, essential, depth } = i;
  const pct = s.monthly > 0 ? (spend.month / s.monthly) * 100 : 100;
  const no = (code: BlockCode, message: string): GuardResult => ({ allow: false, code, pct, message });

  if (depth > s.maxDepth) return no("depth", `Agent chain is too deep (limit ${s.maxDepth}). Request stopped to prevent loops.`);
  if (spend.duplicatesRecent > 0) return no("duplicate", "The same request was just sent. Wait a few minutes or change the wording — repeated requests are blocked to save budget.");
  if (spend.requestsToday >= s.maxRequestsPerDay) return no("daily_requests", `Daily limit of ${s.maxRequestsPerDay} AI requests reached. Try again tomorrow.`);
  if (spend.month >= s.monthly) return no("budget_exhausted", `The monthly AI budget (${thb(s.monthly)}) is used up. New AI requests are stopped until next month or until you change the budget.`);
  if (spend.month + projected > s.monthly) return no("would_exceed", `This request could cost up to ${thb(projected)}, which would pass the monthly AI budget (${thb(s.monthly)} left: ${thb(Math.max(0, s.monthly - spend.month))}). Not sent.`);
  const cap = tier === "advanced" ? s.advanced : s.general;
  if (spend.monthByTier[tier] + projected > cap) return no("tier_cap", `The ${tier === "advanced" ? "advanced" : "general"} AI allowance (${thb(cap)}) would be exceeded. Not sent.`);
  if (pct >= s.restrictPct && !essential) return no("restricted", `AI budget is ${Math.round(pct)}% used — only essential requests (plans and approved tasks) are allowed now.`);
  if (s.daily !== null && spend.today + projected > s.daily) return no("daily_budget", `Today's AI limit (${thb(s.daily)}) would be exceeded. Try again tomorrow.`);
  if (pct >= s.warnPct) return { allow: true, level: "warn", pct, message: `AI budget is ${Math.round(pct)}% used.` };
  return { allow: true, level: "ok", pct };
}

export type BudgetLevel = "ok" | "warn" | "restricted" | "stopped";
export function levelOf(s: BudgetSettings, monthSpend: number): BudgetLevel {
  const pct = s.monthly > 0 ? (monthSpend / s.monthly) * 100 : 100;
  return pct >= 100 ? "stopped" : pct >= s.restrictPct ? "restricted" : pct >= s.warnPct ? "warn" : "ok";
}
