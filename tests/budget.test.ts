import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { BudgetBlocked, DEFAULT_SETTINGS, EMPTY_SPEND, costThb, guard, levelOf, projectedCost, type Spend } from "@/lib/ai/budget";
import { modelFor, tierFor } from "@/lib/ai/models";
import { byMonth, readUsage, summarize } from "@/lib/ai/ledger";
import { guardedComplete, resetLedgerFlag } from "@/lib/ai/usage";
import { ProviderUnavailable } from "@/lib/agents/provider";
import { AGENTS, FUNCTION_GROUPS, functionOf, getAgent } from "@/lib/agents/registry";

const S = DEFAULT_SETTINGS;
const spend = (o: Partial<Spend> = {}): Spend => ({ ...EMPTY_SPEND, monthByTier: { light: 0, advanced: 0 }, ...o });
const run = (sp: Spend, over: Partial<Parameters<typeof guard>[0]> = {}) =>
  guard({ s: S, spend: sp, tier: "light", projected: 0.5, essential: false, depth: 1, ...over });

describe("budget rules", () => {
  it("defaults match the owner's plan: 250 normal, 50 reserve, 150 + 100 allowances", () => {
    expect([S.monthly, S.reserve, S.general, S.advanced]).toEqual([250, 50, 150, 100]);
    expect(S.general + S.advanced).toBeLessThanOrEqual(S.monthly);
  });
  it("allows normal use and warns at 70%", () => {
    expect(run(spend({ month: 10 }))).toMatchObject({ allow: true, level: "ok" });
    expect(run(spend({ month: 175, monthByTier: { light: 100, advanced: 75 } }))).toMatchObject({ allow: true, level: "warn" });
    expect(levelOf(S, 175)).toBe("warn");
  });
  it("rule 3: at 85% non-essential requests stop but essential ones continue", () => {
    const sp = spend({ month: 215, monthByTier: { light: 120, advanced: 95 } });
    expect(run(sp, { essential: false })).toMatchObject({ allow: false, code: "restricted" });
    expect(run(sp, { essential: true })).toMatchObject({ allow: true });
    expect(levelOf(S, 215)).toBe("restricted");
  });
  it("rule 4: at 100% of the normal budget every new request is stopped", () => {
    expect(run(spend({ month: 250 }), { essential: true })).toMatchObject({ allow: false, code: "budget_exhausted" });
    expect(run(spend({ month: 300 }), { essential: true })).toMatchObject({ allow: false, code: "budget_exhausted" });
    expect(levelOf(S, 250)).toBe("stopped");
  });
  it("rule 1: blocks a request whose projected cost would pass the budget", () => {
    const r = run(spend({ month: 249.8 }), { projected: 0.5, essential: true });
    expect(r).toMatchObject({ allow: false, code: "would_exceed" });
  });
  it("the reserve is never spendable: nothing above 250 is allowed", () => {
    expect(run(spend({ month: 251 }), { essential: true }).allow).toBe(false);
  });
  it("allowance per tier is enforced", () => {
    expect(run(spend({ month: 120, monthByTier: { light: 20, advanced: 100 } }), { tier: "advanced", essential: true, projected: 1 })).toMatchObject({ allow: false, code: "tier_cap" });
    expect(run(spend({ month: 151, monthByTier: { light: 151, advanced: 0 } }), { tier: "light", essential: true, projected: 1 })).toMatchObject({ allow: false, code: "tier_cap" });
  });
  it("rule 7: agent depth beyond the limit and repeated identical requests are blocked", () => {
    expect(run(spend(), { depth: S.maxDepth + 1 })).toMatchObject({ allow: false, code: "depth" });
    expect(run(spend({ duplicatesRecent: 1 }))).toMatchObject({ allow: false, code: "duplicate" });
  });
  it("daily request and daily money limits apply", () => {
    expect(run(spend({ requestsToday: S.maxRequestsPerDay }))).toMatchObject({ allow: false, code: "daily_requests" });
    expect(run(spend({ today: 29.9 }), { projected: 0.5, essential: true })).toMatchObject({ allow: false, code: "daily_budget" });
  });
  it("cost uses configurable prices and exchange rate", () => {
    expect(costThb("light", 1_000_000, 1_000_000, S)).toBeCloseTo((0.1 + 0.5) * 36, 6);
    expect(costThb("advanced", 1000, 500, { ...S, usdThb: 40 })).toBeCloseTo(((1000 * 2 + 500 * 10) / 1e6) * 40, 8);
    expect(projectedCost("light", 4000, 1800, S)).toBeGreaterThan(0);
  });
  it("summarizes month and today from the ledger", () => {
    const now = new Date().toISOString();
    const sp = summarize([{ tier: "light", cost_thb: 1.5, created_at: now }, { tier: "advanced", cost_thb: 2, created_at: "2020-01-01T00:00:00Z" }], now.slice(0, 10));
    expect(sp.month).toBeCloseTo(3.5); expect(sp.monthByTier.advanced).toBe(2); expect(sp.requestsToday).toBe(1);
  });
});

describe("grouping and history", () => {
  it("places all 23 agents in the four functional groups", () => {
    const counts = FUNCTION_GROUPS.map((g) => AGENTS.filter((a) => functionOf(a) === g.key).length);
    expect(counts.reduce((n, c) => n + c, 0)).toBe(23);
    expect(counts[0]).toBe(1);
    expect(counts.every((c) => c > 0)).toBe(true);
  });
  it("sends advanced analysis to the Approval Center", () => {
    for (const a of AGENTS.filter((x) => x.advanced)) expect(a.approvalKinds[0]).toBe("other");
  });
  it("reads past the 1000-row page limit", async () => {
    const pages: number[] = [];
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "order"]) b[m] = () => b;
    b.range = async (from: number) => { pages.push(from); return { data: Array.from({ length: from === 0 ? 1000 : 5 }, () => ({})), error: null }; };
    const r = await readUsage({ from: () => b } as never, "o", "2026-12-01");
    expect(r.rows).toHaveLength(1005); expect(pages).toEqual([0, 1000]);
  });
  it("groups usage by Bangkok month", () => {
    expect(byMonth([{ cost_thb: 1, created_at: "2026-11-30T18:00:00Z" }, { cost_thb: 2, created_at: "2026-11-30T10:00:00Z" }]))
      .toEqual([{ month: "2026-12", cost: 1, requests: 1 }, { month: "2026-11", cost: 2, requests: 1 }]);
  });
});

describe("model routing", () => {
  it("Haiku by default; Sonnet only for advanced agents; ids come from the environment", () => {
    expect(modelFor("light", {})).toBe("claude-haiku-5-5");
    expect(modelFor("advanced", {})).toBe("claude-sonnet-5-5");
    expect(modelFor("light", { ANTHROPIC_MODEL_HAIKU: "custom-haiku" })).toBe("custom-haiku");
    expect(tierFor({}, {})).toBe("light");
    expect(tierFor({ advanced: true }, {})).toBe("advanced");
    const adv = AGENTS.filter((a) => a.advanced).map((a) => a.key);
    expect(adv).toEqual(["business_strategist", "pricing_analyst"]);
    expect(tierFor(getAgent("copywriter_th")!, {})).toBe("light");
  });
  it("all 23 agents are preserved and no Opus model is configured", () => {
    expect(AGENTS).toHaveLength(23);
    expect(modelFor("light", {}) + modelFor("advanced", {})).not.toMatch(/opus/i);
  });
});

// ---- guardedComplete with a fake database and fake provider ---------------------------
function fakeDb(opts: { settingsError?: boolean; usage?: { tier: "light" | "advanced"; cost_thb: number; created_at: string }[]; duplicates?: number; settings?: object | null }) {
  const rpc = vi.fn(async () => ({ error: null }));
  const from = (table: string) => {
    const b: Record<string, unknown> = {};
    const result = () => {
      if (table === "ai_budget_settings") return { data: opts.settings ?? null, error: opts.settingsError ? { code: "x" } : null };
      if (table === "ai_usage") return { data: opts.usage ?? [], count: opts.duplicates ?? 0, error: null };
      return { data: null, error: null };
    };
    for (const m of ["select", "eq", "gte", "order", "limit", "range"]) b[m] = () => b;
    b.maybeSingle = async () => result();
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return b;
  };
  return { db: { from, rpc } as never, rpc };
}
const reply = (input = 1200, output = 300) => new Response(JSON.stringify({ content: [{ type: "text", text: "สวัสดีค่ะ" }], model: "claude-haiku-5-5", usage: { input_tokens: input, output_tokens: output } }), { status: 200 });
const args = (db: never, over = {}) => ({ supabase: db, orgId: "o", workspaceId: "w", agentKey: "copywriter_th", tier: "light" as const, essential: true, depth: 1,
  req: { system: "SYSTEM", messages: [{ role: "user" as const, content: "เขียนแคปชัน" }] }, ...over });

describe("guardedComplete", () => {
  const keep = { ...process.env };
  beforeEach(() => { process.env.ANTHROPIC_API_KEY = "test-key-not-real"; });
  afterEach(() => { process.env = { ...keep }; vi.unstubAllGlobals(); resetLedgerFlag(); });

  it("stops without calling the provider once the budget is used up", async () => {
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    const { db, rpc } = fakeDb({ usage: [{ tier: "light", cost_thb: 150, created_at: new Date().toISOString() }, { tier: "advanced", cost_thb: 100, created_at: new Date().toISOString() }] });
    await expect(guardedComplete(args(db))).rejects.toBeInstanceOf(BudgetBlocked);
    expect(f).not.toHaveBeenCalled(); expect(rpc).not.toHaveBeenCalled();
  });
  it("sends to Haiku, then records the provider-reported tokens and cost", async () => {
    const f = vi.fn(async () => reply(1200, 300)); vi.stubGlobal("fetch", f);
    const { db, rpc } = fakeDb({});
    const r = await guardedComplete(args(db));
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body).model).toBe("claude-haiku-5-5");
    expect(r.costThb).toBeCloseTo(((1200 * 0.1 + 300 * 0.5) / 1e6) * 36, 8);
    const call = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>]);
    expect(call[0]).toBe("record_ai_usage");
    expect(call[1]).toMatchObject({ p_in: 1200, p_out: 300, p_tier: "light", p_reported: true, p_workspace: "w" });
  });
  it("uses Sonnet only when the agent is advanced", async () => {
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    await guardedComplete(args(fakeDb({}).db, { tier: "advanced", agentKey: "business_strategist" }));
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body).model).toBe("claude-sonnet-5-5");
  });
  it("blocks repeated identical requests and over-deep chains before any provider call", async () => {
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    await expect(guardedComplete(args(fakeDb({ duplicates: 1 }).db))).rejects.toMatchObject({ code: "duplicate" });
    await expect(guardedComplete(args(fakeDb({}).db, { depth: 3 }))).rejects.toMatchObject({ code: "depth" });
    expect(f).not.toHaveBeenCalled();
  });
  it("records an empty answer that the provider still charged for", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ content: [], model: "claude-haiku-5-5", usage: { input_tokens: 900, output_tokens: 1800 } }))));
    const { db, rpc } = fakeDb({});
    await expect(guardedComplete(args(db))).rejects.toThrow(/empty answer/);
    expect((rpc.mock.calls[0] as unknown as [string, object])[1]).toMatchObject({ p_in: 900, p_out: 1800, p_reported: true });
  });
  it("records a worst-case estimate when the answer times out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }));
    const { db, rpc } = fakeDb({});
    await expect(guardedComplete(args(db))).rejects.toThrow(/too long/);
    expect((rpc.mock.calls[0] as unknown as [string, object])[1]).toMatchObject({ p_out: 1800, p_reported: false });
  });
  it("stops further requests when a cost could not be saved", async () => {
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    const { db, rpc } = fakeDb({});
    rpc.mockResolvedValueOnce({ error: { code: "x" } } as never);
    await guardedComplete(args(db));
    await expect(guardedComplete(args(db))).rejects.toBeInstanceOf(BudgetBlocked);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("pauses when the owner's limits cannot be read", async () => {
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    await expect(guardedComplete(args(fakeDb({ settingsError: true }).db))).rejects.toBeInstanceOf(BudgetBlocked);
    expect(f).not.toHaveBeenCalled();
  });
  it("keeps effort low on 5.5 models", async () => {
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    await guardedComplete(args(fakeDb({}).db));
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body).output_config).toEqual({ effort: "low" });
  });
  it("without an API key nothing is sent", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const f = vi.fn(async () => reply()); vi.stubGlobal("fetch", f);
    await expect(guardedComplete(args(fakeDb({}).db))).rejects.toBeInstanceOf(ProviderUnavailable);
    expect(f).not.toHaveBeenCalled();
  });
});

// ---- static guarantees ------------------------------------------------------------------
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}
const SRC = path.resolve(__dirname, "../src");
const files = walk(SRC);

describe("static guarantees", () => {
  it("the API key never reaches the browser: no client file mentions it and no NEXT_PUBLIC secret exists", () => {
    for (const f of files) {
      const t = readFileSync(f, "utf8");
      if (/^["']use client["']/m.test(t.slice(0, 200))) {
        expect(t, f).not.toMatch(/ANTHROPIC|OPENAI|serverEnv|budgetEnv|server-only/);
      }
      expect(t, f).not.toMatch(/NEXT_PUBLIC_[A-Z_]*(ANTHROPIC|OPENAI|SECRET|SERVICE_ROLE)/);
    }
  });
  it("only the agent actions and the agent service can reach the AI; routine monitoring never does", () => {
    const allowed = new Set(["src/lib/agents/service.ts", "src/app/(app)/agents/actions.ts", "src/lib/ai/usage.ts", "src/lib/agents/orchestration/run-agent.ts"]); // run-agent.ts is the one guarded gateway for tracked agent runs; activeProvider() only checks that a key exists
    for (const f of files) {
      const rel = path.relative(path.resolve(SRC, ".."), f).split(path.sep).join("/");
      const t = readFileSync(f, "utf8");
      const callsAi = /import\s*\{[^}]*\bcomplete\b[^}]*\}\s*from\s*["'][^"']*provider["']/.test(t) || /from ["'][^"']*ai\/usage["']/.test(t);
      if (callsAi) expect(allowed.has(rel), `${rel} must not call the AI`).toBe(true);
    }
    for (const page of ["dashboard", "projects", "calendar", "finance", "clients", "brands", "settings"]) {
      const own = files.filter((x) => x.split(path.sep).join("/").includes(`/(app)/${page}/`));
      expect(own.length, page).toBeGreaterThan(0);
      for (const f of own) {
        expect(readFileSync(f, "utf8"), f).not.toMatch(/agents\/provider|ai\/usage|guardedComplete|api\.anthropic\.com/);
      }
    }
  });
  it("service code never tells a task to create more tasks (no agent loops)", () => {
    const t = readFileSync(path.join(SRC, "lib/agents/service.ts"), "utf8");
    expect(t).not.toMatch(/from\("agent_tasks"\)\.insert/);
    expect(t).toMatch(/depth: 2/);
  });
});
