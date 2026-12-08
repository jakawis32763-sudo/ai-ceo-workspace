import { describe, expect, it } from "vitest";
import { AGENTS, AGENT_GROUPS, ORCHESTRATOR_KEY, agentsForKind, getAgent } from "../src/lib/agents/registry";
import { ALWAYS_APPROVE, canBeAssigned, canChat, canPlan, canRunPlan, clampAutonomy, decide } from "../src/lib/agents/policy";
import { MAX_PLAN_TASKS, buildPlannerPrompt, buildSystemPrompt, buildTaskMessage, extractJson, parsePlan } from "../src/lib/agents/prompt";
import { ProviderError, ProviderUnavailable, activeProvider, complete } from "../src/lib/agents/provider";

const ws = { code: "A", name: "Personal Freelance", kind: "freelance" as const };

describe("agent registry", () => {
  it("has 23 agents with unique keys in the planned groups", () => {
    expect(AGENTS).toHaveLength(23);
    expect(new Set(AGENTS.map((a) => a.key)).size).toBe(23);
    const count = (g: string) => AGENTS.filter((a) => a.group === g).length;
    expect([count("management"), count("creative"), count("social"), count("finance"), count("studio3d"), count("admin")]).toEqual([5, 5, 4, 4, 4, 1]);
    expect(AGENT_GROUPS.map((g) => g.key)).toEqual(["management", "creative", "social", "finance", "studio3d", "admin"]);
  });
  it("keeps village administration separate from business agents", () => {
    expect(agentsForKind("village_admin").map((a) => a.key)).toContain("village_admin_assistant");
    expect(agentsForKind("company").map((a) => a.key)).not.toContain("village_admin_assistant");
    expect(agentsForKind("village_admin").map((a) => a.key)).not.toContain("document_preparer");
    expect(agentsForKind("freelance").map((a) => a.key)).not.toContain("village_admin_assistant");
  });
  it("routes publishing, documents and tax through approvals", () => {
    expect(getAgent("publishing_coordinator")!.approvalKinds[0]).toBe("publish_post");
    expect(getAgent("document_preparer")!.approvalKinds[0]).toBe("send_document");
    expect(getAgent("tax_evidence_organizer")!.approvalKinds[0]).toBe("tax_submission");
  });
});

describe("policy engine", () => {
  it("never lets high autonomy skip approval for consequential actions", () => {
    for (const k of ALWAYS_APPROVE) {
      if (k === "sensitive_data") continue;
      expect(decide(5, k)).toBe("require_approval");
      expect(decide(1, k)).toBe("require_approval");
    }
  });
  it("denies sensitive data unless the workspace enabled it", () => {
    expect(decide(5, "sensitive_data")).toBe("deny");
    expect(decide(5, "sensitive_data", { sensitiveEnabled: true })).toBe("require_approval");
  });
  it("lets only level 4+ run low-risk 'other' actions unattended", () => {
    expect(decide(3, "other")).toBe("require_approval");
    expect(decide(4, "other")).toBe("allow");
  });
  it("gates capabilities by level", () => {
    expect([canChat(1), canBeAssigned(1), canPlan(2), canRunPlan(3)]).toEqual([true, false, false, false]);
    expect([canBeAssigned(2), canPlan(3), canRunPlan(4)]).toEqual([true, true, true]);
    expect([clampAutonomy(9), clampAutonomy(0), clampAutonomy("x"), clampAutonomy(3.4)]).toEqual([5, 1, 2, 3]);
  });
});

describe("prompts", () => {
  const agent = getAgent("content_creator")!;
  it("contains the safety rules, workspace and brand but no business identifiers", () => {
    const p = buildSystemPrompt({ agent, workspace: ws, today: "2026-12-09",
      brand: { name: "Fairy Nails", name_th: null, description: "Nail & spa", colors: ["#aa88ff"], fonts: ["Mitr"], tone_of_voice: "friendly", target_audience: null, content_strategy: null, preferences: null },
      memories: [{ category: "owner_preference", content: "Short captions" }] });
    expect(p).toContain("never invent");
    expect(p).toContain("Never say you have posted");
    expect(p).toContain("Workspace: A · Personal Freelance");
    expect(p).toContain("Tone of voice: friendly");
    expect(p).toContain("[owner_preference] Short captions");
    expect(p).toContain("NOT included");
    expect(p).not.toMatch(/\d{13}/);
  });
  it("omits memory and brand blocks when none are given", () => {
    const p = buildSystemPrompt({ agent, workspace: ws, today: "2026-12-09" });
    expect(p).not.toContain("Brand identity");
    expect(p).not.toContain("Owner-approved memory");
  });
  it("lists only the roster in the planner prompt and never the orchestrator", () => {
    const roster = agentsForKind("freelance");
    const p = buildPlannerPrompt(roster, "base");
    expect(p).toContain("content_creator:");
    expect(p).not.toContain("orchestrator:");
    expect(p).not.toContain("village_admin_assistant:");
  });
  it("includes earlier results in a task message", () => {
    const m = buildTaskMessage({ title: "B", instruction: "do b" }, [{ title: "A", agent_key: "content_creator", result: "result A" }, { title: "skip", agent_key: "x", result: null }]);
    expect(m).toContain("result A");
    expect(m).not.toContain("skip");
  });
});

describe("plan parsing", () => {
  const allowed = new Set(agentsForKind("freelance").map((a) => a.key));
  const good = '{"summary":"s","tasks":[{"agent_key":"content_creator","title":"Ideas","instruction":"7 ideas"},{"agent_key":"publishing_coordinator","title":"Checklist","instruction":"go"}]}';
  it("parses JSON inside code fences and prose", () => {
    expect(extractJson("Sure!\n```json\n" + good + "\n```")).toMatchObject({ summary: "s" });
    expect(extractJson("no json here")).toBeNull();
    expect(extractJson("{broken")).toBeNull();
  });
  it("takes the approval class from the registry, not from the model", () => {
    const p = parsePlan(good.replace('"instruction":"go"', '"instruction":"go","approval_kind":"other"'), allowed)!;
    expect(p.tasks.map((t) => t.approval_kind)).toEqual([null, "publish_post"]);
  });
  it("drops unknown agents, the orchestrator and agents not allowed in the workspace", () => {
    const text = JSON.stringify({ tasks: [
      { agent_key: "ghost", title: "x", instruction: "x" },
      { agent_key: ORCHESTRATOR_KEY, title: "x", instruction: "x" },
      { agent_key: "village_admin_assistant", title: "x", instruction: "x" },
      { agent_key: "content_creator", title: "ok", instruction: "ok" }] });
    const p = parsePlan(text, allowed)!;
    expect(p.tasks).toHaveLength(1);
    expect(p.dropped).toBe(3);
  });
  it("caps the number of tasks and rejects empty or malformed plans", () => {
    const many = JSON.stringify({ tasks: Array.from({ length: 20 }, (_, i) => ({ agent_key: "content_creator", title: `t${i}`, instruction: "i" })) });
    expect(parsePlan(many, allowed)!.tasks).toHaveLength(MAX_PLAN_TASKS);
    expect(parsePlan('{"tasks":[]}', allowed)).toBeNull();
    expect(parsePlan('{"tasks":"nope"}', allowed)).toBeNull();
    expect(parsePlan("hello", allowed)).toBeNull();
  });
});

describe("provider adapter", () => {
  const req = { system: "sys", messages: [{ role: "user" as const, content: "hi" }] };
  const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
  const fail = (status: number) => (async () => new Response("{}", { status })) as unknown as typeof fetch;

  it("reports unavailable without a key, and never calls the network", async () => {
    let called = false;
    const f = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
    await expect(complete(req, { keys: { anthropicKey: null, openaiKey: null }, fetch: f })).rejects.toBeInstanceOf(ProviderUnavailable);
    expect(called).toBe(false);
    expect(activeProvider({ anthropicKey: null, openaiKey: null })).toBeNull();
  });
  it("calls Anthropic with the key in a header, not the body", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const f = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(JSON.stringify({ content: [{ type: "text", text: " Hello " }], usage: { input_tokens: 5, output_tokens: 2 }, model: "m1" })); }) as unknown as typeof fetch;
    const r = await complete(req, { keys: { anthropicKey: "sk-test", openaiKey: null }, fetch: f });
    expect(r).toEqual({ text: "Hello", provider: "anthropic", model: "m1", usage: { input: 5, output: 2 } });
    expect(seen!.url).toBe("https://api.anthropic.com/v1/messages");
    expect((seen!.init.headers as Record<string, string>)["x-api-key"]).toBe("sk-test");
    expect(String(seen!.init.body)).not.toContain("sk-test");
  });
  it("falls back to OpenAI when only that key exists", async () => {
    const r = await complete(req, { keys: { anthropicKey: null, openaiKey: "k" }, fetch: ok({ choices: [{ message: { content: "yo" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) });
    expect(r.provider).toBe("openai");
    expect(r.text).toBe("yo");
  });
  it("turns provider failures into friendly errors without leaking keys", async () => {
    const keys = { anthropicKey: "sk-secret", openaiKey: null };
    for (const [status, re] of [[401, /rejected the API key/], [429, /rate-limiting/], [500, /temporarily unavailable/]] as const) {
      const err = await complete(req, { keys, fetch: fail(status) }).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.message).toMatch(re);
      expect(err.message).not.toContain("sk-secret");
    }
    await expect(complete(req, { keys, fetch: ok({ content: [] }) })).rejects.toThrow(/empty answer/);
    await expect(complete(req, { keys, fetch: (async () => { throw new Error("boom sk-secret"); }) as unknown as typeof fetch })).rejects.toThrow(/Could not reach/);
  });
});
