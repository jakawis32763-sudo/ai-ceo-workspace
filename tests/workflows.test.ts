import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AwaitApprovalError, DEFAULT_ACTIONS, PermanentError, deterministicId, evalCondition, fireEvent, getPath, matchesTrigger, nextDelayMs, canRetry,
  parseDefinition, resolveRefs, runExecution, startManualExecution,
  type ActionRegistry, type ExecutionRow, type Json, type StepRunRow, type WorkflowStore,
} from "../src/lib/workflows";

// ---------- in-memory store that mimics the database rules (lease, fencing, run_after, concurrency) ----------
class MemStore implements WorkflowStore {
  exec: ExecutionRow & { run_after: number; locked_by: string | null; lease_until: number; output?: Json; error?: string | null };
  steps = new Map<string, StepRunRow>();
  others = 0;                       // other running executions of the same workflow (concurrency tests)
  maxConcurrency = 1;
  constructor(public definition: unknown, public clock: { t: number }, input: Record<string, Json> = {}, timeoutMs = 600_000) {
    this.exec = { id: "e1", workspace_id: "w1", workflow_id: "f1", version_id: "v1", trigger_kind: "manual", idempotency_key: "k",
      status: "queued", input, timeout_at: new Date(clock.t + timeoutMs).toISOString(), attempts: 0,
      run_after: clock.t, locked_by: null, lease_until: 0 };
  }
  async claim(_id: string, worker: string, lease: number) {
    const e = this.exec, t = this.clock.t;
    const ok = (e.status === "queued" && e.run_after <= t) || (e.status === "running" && e.lease_until < t);
    if (!ok || this.others >= this.maxConcurrency) return null;
    Object.assign(e, { status: "running", locked_by: worker, lease_until: t + lease * 1000, attempts: e.attempts + 1 });
    return { ...e };
  }
  async loadDefinition() { return this.definition; }
  async listStepRuns() { return [...this.steps.values()]; }
  async startStep(_e: ExecutionRow, s: { key: string; position: number; action: string; attempt: number; input: Json }) {
    const prev = this.steps.get(s.key);
    if (prev && ["succeeded", "failed", "skipped"].includes(prev.status)) throw new Error("step is terminal");
    this.steps.set(s.key, { step_key: s.key, position: s.position, action: s.action, status: "running", attempt: s.attempt, output: null, error: null, next_attempt_at: null });
  }
  async finishStep(_e: ExecutionRow, key: string, p: { status: StepRunRow["status"]; output?: Json; error?: string; nextAttemptAt?: Date }) {
    const prev = this.steps.get(key)!;
    if (["succeeded", "failed", "skipped"].includes(prev.status)) throw new Error("step is terminal");
    this.steps.set(key, { ...prev, status: p.status, output: p.output ?? null, error: p.error ?? null, next_attempt_at: p.nextAttemptAt?.toISOString() ?? null });
  }
  async heartbeat(_id: string, worker: string, lease: number) {
    if (this.exec.locked_by !== worker || this.exec.status !== "running") return false;
    this.exec.lease_until = this.clock.t + lease * 1000;
    return true;
  }
  async finishExecution(_id: string, worker: string, p: { status: ExecutionRow["status"]; output?: Json; error?: string; runAfter?: Date }) {
    if (this.exec.locked_by !== worker || this.exec.status !== "running") return false;
    this.exec.status = p.status; this.exec.output = p.output; this.exec.error = p.error ?? null;
    if (p.status === "queued") { this.exec.run_after = p.runAfter!.getTime(); }
    this.exec.locked_by = null; this.exec.lease_until = 0;
    return true;
  }
}

const SB = {} as SupabaseClient;
const mk = (def: unknown, input: Record<string, Json> = {}, timeoutMs?: number) => {
  const clock = { t: 1_000_000 };
  return { store: new MemStore(def, clock, input, timeoutMs), clock };
};
const run = (s: MemStore, registry: ActionRegistry, worker = "w", clock = s.clock) =>
  runExecution(s, "e1", { worker, supabase: SB, registry, now: () => new Date(clock.t), rand: () => 0.5 });
const def = (steps: unknown[], extra: object = {}) => ({ schemaVersion: 1, steps, ...extra });

const anyParams = z.record(z.string(), z.unknown()) as never;
function registryWith(calls: Record<string, number>, behaviours: Record<string, (n: number) => Promise<Record<string, Json>>>): ActionRegistry {
  const reg: ActionRegistry = { ...DEFAULT_ACTIONS };
  for (const [name, fn] of Object.entries(behaviours)) {
    reg[name] = { params: anyParams, run: async () => { calls[name] = (calls[name] ?? 0) + 1; return fn(calls[name]); } };
  }
  return reg;
}

describe("definition validation", () => {
  it("accepts a valid definition and fills defaults", () => {
    const r = parseDefinition(def([{ key: "hello", action: "log", params: { message: "hi" } }]));
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.definition.timeoutMs).toBe(600_000); expect(r.definition.steps[0].onFailure).toBe("fail"); }
  });
  it("rejects unknown actions, including ones that are not built yet", () => {
    for (const action of ["send_notification", "call_integration", "eval"]) {
      expect(parseDefinition(def([{ key: "a", action, params: {} }])).ok).toBe(false);
    }
  });
  it("rejects extra keys, duplicate keys, bad parameters and bad keys", () => {
    expect(parseDefinition({ ...def([{ key: "a", action: "log", params: { message: "x" } }]), script: "1+1" }).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "x" }, code: "x" }])).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "x" } }, { key: "a", action: "log", params: { message: "y" } }])).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: 5 } }])).ok).toBe(false);
    expect(parseDefinition(def([{ key: "A-1", action: "log", params: { message: "x" } }])).ok).toBe(false);
    expect(parseDefinition(def([])).ok).toBe(false);
  });
  it("only lets references point at the input or earlier steps", () => {
    const fwd = def([{ key: "a", action: "log", params: { message: "{{steps.b.output}}" } }, { key: "b", action: "log", params: { message: "x" } }]);
    expect(parseDefinition(fwd).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "{{secrets.key}}" } }])).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "{{input.__proto__.x}}" } }])).ok).toBe(false);
    const ok = def([{ key: "a", action: "log", params: { message: "x" } }, { key: "b", action: "log", params: { message: "{{steps.a.message}}" } }]);
    expect(parseDefinition(ok).ok).toBe(true);
  });
  it("limits steps and size and validates retry policy", () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ key: `s${i}`, action: "log", params: { message: "x" } }));
    expect(parseDefinition(def(many)).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "x" }, retry: { maxAttempts: 99 } }])).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "x" }, retry: { baseDelayMs: 5000, maxDelayMs: 1000 } }])).ok).toBe(false);
    expect(parseDefinition(def([{ key: "a", action: "log", params: { message: "x".repeat(70_000) } }])).ok).toBe(false);
  });
});

describe("data-only expressions", () => {
  const scope = { input: { n: 5, name: "Fairy", tags: ["a", "b"] }, steps: { a: { id: "t1", count: 3 } } };
  it("resolves whole references with their type and embedded ones as text", () => {
    expect(resolveRefs("{{input.n}}", scope)).toBe(5);
    expect(resolveRefs("Hi {{input.name}} #{{steps.a.count}}", scope)).toBe("Hi Fairy #3");
    expect(resolveRefs({ x: ["{{steps.a.id}}"] }, scope)).toEqual({ x: ["t1"] });
    expect(resolveRefs("{{input.missing}}", scope)).toBeNull();
  });
  it("cannot reach prototypes", () => {
    expect(getPath(scope, "input.__proto__")).toBeUndefined();
    expect(getPath(scope, "input.constructor.name")).toBeUndefined();
    expect(getPath(scope, "input.toString")).toBeUndefined();
  });
  it("evaluates fixed comparisons only", () => {
    expect(evalCondition({ ref: "input.n", op: "gt", value: 3 }, scope)).toBe(true);
    expect(evalCondition({ ref: "input.n", op: "gt", value: "3" }, scope)).toBe(false);
    expect(evalCondition({ ref: "input.tags", op: "contains", value: "b" }, scope)).toBe(true);
    expect(evalCondition({ ref: "input.name", op: "in", value: ["X", "Fairy"] }, scope)).toBe(true);
    expect(evalCondition({ all: [{ ref: "input.n", op: "eq", value: 5 }, { ref: "steps.a.id", op: "exists" }] }, scope)).toBe(true);
    expect(evalCondition({ any: [{ ref: "input.n", op: "eq", value: 1 }, { ref: "input.zzz", op: "not_exists" }] }, scope)).toBe(true);
  });
});

describe("retry policy", () => {
  const exp = { maxAttempts: 4, backoff: "exponential" as const, baseDelayMs: 1000, maxDelayMs: 5000 };
  it("grows exponentially, caps, and supports fixed delay", () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 4].map((a) => nextDelayMs(exp, a, mid))).toEqual([1000, 2000, 4000, 5000]);
    expect(nextDelayMs({ ...exp, backoff: "fixed" }, 3, mid)).toBe(1000);
  });
  it("applies +-20% jitter and never exceeds the cap", () => {
    expect(nextDelayMs(exp, 1, () => 0)).toBe(800);
    expect(nextDelayMs(exp, 4, () => 1)).toBe(5000);
  });
  it("allows retries only below maxAttempts", () => {
    expect([1, 3, 4].map((a) => canRetry(exp, a))).toEqual([true, true, false]);
  });
});

describe("runner", () => {
  it("runs steps in order, passes outputs between steps and completes", async () => {
    const { store } = mk(def([
      { key: "a", action: "log", params: { message: "hello {{input.who}}" } },
      { key: "b", action: "log", params: { message: "got: {{steps.a.message}}" } },
    ]), { who: "CEO" });
    const r = await run(store, DEFAULT_ACTIONS);
    expect(r.status).toBe("completed");
    expect(store.steps.get("b")!.output).toEqual({ message: "got: hello CEO" });
    expect(store.exec.status).toBe("completed");
  });

  it("skips a step whose condition is false", async () => {
    const { store } = mk(def([
      { key: "a", action: "log", params: { message: "x" }, when: { ref: "input.go", op: "eq", value: true } },
      { key: "b", action: "log", params: { message: "y" } },
    ]), { go: false });
    expect((await run(store, DEFAULT_ACTIONS)).status).toBe("completed");
    expect(store.steps.get("a")!.status).toBe("skipped");
    expect(store.steps.get("b")!.status).toBe("succeeded");
  });

  it("retries with back-off, durably, and succeeds on a later attempt without redoing finished steps", async () => {
    const calls: Record<string, number> = {};
    const reg = registryWith(calls, {
      first: async () => ({ ok: true }),
      flaky: async (n) => { if (n < 3) throw new Error("temporary outage"); return { ok: true }; },
    });
    const { store, clock } = mk(def([
      { key: "one", action: "first", params: {} },
      { key: "two", action: "flaky", params: {}, retry: { maxAttempts: 3, backoff: "fixed", baseDelayMs: 1000, maxDelayMs: 1000 } },
    ]));
    const r1 = await run(store, reg);
    expect(r1.status).toBe("retry_scheduled");
    expect(store.exec.status).toBe("queued");
    expect(store.steps.get("two")!.status).toBe("retry_wait");
    expect(await run(store, reg)).toEqual({ status: "not_claimed" });     // too early: back-off not elapsed
    clock.t += 1000;
    expect((await run(store, reg)).status).toBe("retry_scheduled");
    clock.t += 1000;
    expect((await run(store, reg)).status).toBe("completed");
    expect(calls).toEqual({ first: 1, flaky: 3 });                          // step "one" ran exactly once
    expect(store.steps.get("two")!.attempt).toBe(3);
  });

  it("fails when retries are exhausted", async () => {
    const calls: Record<string, number> = {};
    const reg = registryWith(calls, { bad: async () => { throw new Error("down"); } });
    const { store, clock } = mk(def([{ key: "x", action: "bad", params: {}, retry: { maxAttempts: 2, backoff: "fixed", baseDelayMs: 100, maxDelayMs: 100 } }]));
    expect((await run(store, reg)).status).toBe("retry_scheduled");
    clock.t += 200;
    const r = await run(store, reg);
    expect(r.status).toBe("failed");
    expect(store.exec.status).toBe("failed");
    expect(calls.bad).toBe(2);
  });

  it("never retries permanent errors or invalid parameters", async () => {
    const calls: Record<string, number> = {};
    const reg = registryWith(calls, { forbidden: async () => { throw new PermanentError("not allowed"); } });
    const a = mk(def([{ key: "x", action: "forbidden", params: {}, retry: { maxAttempts: 5 } }]));
    expect((await run(a.store, reg)).status).toBe("failed");
    expect(calls.forbidden).toBe(1);
    const b = mk(def([{ key: "t", action: "create_task", params: { title: "{{input.title}}" } }]), { title: "" });
    const r = await run(b.store, DEFAULT_ACTIONS);
    expect(r.status).toBe("failed");
    expect(b.store.steps.get("t")!.error).toMatch(/invalid parameters/);
  });

  it("continues past a failed step when onFailure is continue", async () => {
    const reg = registryWith({}, { bad: async () => { throw new Error("x"); } });
    const { store } = mk(def([
      { key: "x", action: "bad", params: {}, onFailure: "continue" },
      { key: "y", action: "log", params: { message: "after" } },
    ]));
    expect((await run(store, reg)).status).toBe("completed");
    expect(store.steps.get("x")!.status).toBe("failed");
  });

  it("times out a hanging step and treats it as retryable", async () => {
    const reg: ActionRegistry = { ...DEFAULT_ACTIONS, hang: { params: anyParams, run: () => new Promise(() => {}) } };
    const { store } = mk(def([{ key: "h", action: "hang", params: {}, timeoutMs: 100, retry: { maxAttempts: 2 } }]));
    const r = await run(store, reg);
    expect(r.status).toBe("retry_scheduled");
    expect(store.steps.get("h")!.error).toMatch(/timed out/);
  });

  it("fails an execution that exceeded its overall timeout", async () => {
    const { store, clock } = mk(def([{ key: "a", action: "log", params: { message: "x" } }]), {}, 5000);
    clock.t += 6000;
    const r = await run(store, DEFAULT_ACTIONS);
    expect(r).toEqual({ status: "failed", error: "execution timed out" });
  });

  it("recovers after a worker crash: finished steps are reused, the interrupted step is retried", async () => {
    const calls: Record<string, number> = {};
    const reg = registryWith(calls, { a: async () => ({ v: 1 }), b: async () => ({ v: 2 }) });
    const { store, clock } = mk(def([
      { key: "a", action: "a", params: {} },
      { key: "b", action: "b", params: {}, retry: { maxAttempts: 2 } },
    ]));
    // simulate: worker "dead" claimed it, finished step a, started b, then vanished
    await store.claim("e1", "dead", 60);
    await store.startStep(store.exec, { key: "a", position: 0, action: "a", attempt: 1, input: null });
    await store.finishStep(store.exec, "a", { status: "succeeded", output: { v: 1 } });
    await store.startStep(store.exec, { key: "b", position: 1, action: "b", attempt: 1, input: null });
    expect(await run(store, reg, "alive")).toEqual({ status: "not_claimed" });   // lease still valid: nobody steals it
    clock.t += 61_000;                                                            // lease expired
    expect((await run(store, reg, "alive")).status).toBe("completed");
    expect(calls).toEqual({ b: 1 });                                              // "a" was not run again
    expect(store.steps.get("b")!.attempt).toBe(2);
  });

  it("stops crash-looping steps once maxAttempts is used up", async () => {
    const reg = registryWith({}, { b: async () => ({}) });
    const { store, clock } = mk(def([{ key: "b", action: "b", params: {} }]));
    await store.claim("e1", "dead", 60);
    await store.startStep(store.exec, { key: "b", position: 0, action: "b", attempt: 1, input: null });
    clock.t += 61_000;
    expect((await run(store, reg)).status).toBe("failed");
  });

  it("prevents duplicate execution: a second worker cannot claim a running execution", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const reg: ActionRegistry = { ...DEFAULT_ACTIONS, slow: { params: anyParams, run: async () => { await gate; return {}; } } };
    const { store } = mk(def([{ key: "s", action: "slow", params: {} }]));
    const first = run(store, reg, "w1");
    await Promise.resolve(); await Promise.resolve();
    expect(await run(store, reg, "w2")).toEqual({ status: "not_claimed" });
    release();
    expect((await first).status).toBe("completed");
    expect(await run(store, reg, "w3")).toEqual({ status: "not_claimed" });     // already completed
  });

  it("respects the per-workflow concurrency limit", async () => {
    const { store } = mk(def([{ key: "a", action: "log", params: { message: "x" } }]));
    store.others = 1;
    expect(await run(store, DEFAULT_ACTIONS)).toEqual({ status: "not_claimed" });
    store.others = 0;
    expect((await run(store, DEFAULT_ACTIONS)).status).toBe("completed");
  });

  it("stops when cancelled or the lease is lost", async () => {
    const calls: Record<string, number> = {};
    const reg = registryWith(calls, { a: async () => ({}), b: async () => ({}) });
    const { store } = mk(def([{ key: "a", action: "a", params: {} }, { key: "b", action: "b", params: {} }]));
    const orig = store.finishStep.bind(store);
    store.finishStep = async (e, k, p) => { await orig(e, k, p); if (k === "a") store.exec.status = "cancelled"; };
    expect(await run(store, reg)).toEqual({ status: "lease_lost" });
    expect(calls).toEqual({ a: 1 });
  });

  it("fails cleanly on an invalid stored definition", async () => {
    const { store } = mk({ schemaVersion: 1, steps: [{ key: "a", action: "rm_rf", params: {} }] });
    const r = await run(store, DEFAULT_ACTIONS);
    expect(r.status).toBe("failed");
    expect(store.exec.status).toBe("failed");
  });
});

describe("create_task action", () => {
  const ctx = (insert: (row: Record<string, unknown>) => Promise<{ error: { code: string; message: string } | null }>) => ({
    supabase: { from: () => ({ insert }) } as unknown as SupabaseClient,
    workspaceId: "w1", executionId: "e1", stepKey: "t", attempt: 1, idempotencyKey: "e1:t", signal: new AbortController().signal,
  });
  it("uses a deterministic id so a replay cannot create a second task", async () => {
    expect(deterministicId("e1:t")).toBe(deterministicId("e1:t"));
    expect(deterministicId("e1:t")).not.toBe(deterministicId("e1:u"));
    expect(deterministicId("e1:t")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const rows: Record<string, unknown>[] = [];
    const out = await DEFAULT_ACTIONS.create_task.run(ctx(async (r) => { rows.push(r); return { error: null }; }), { title: "Call client" });
    expect(out).toEqual({ taskId: deterministicId("e1:t") });
    expect(rows[0]).toMatchObject({ workspace_id: "w1", title: "Call client", priority: "medium" });
  });
  it("treats a duplicate-key error as success and a foreign-key error as permanent", async () => {
    const dup = await DEFAULT_ACTIONS.create_task.run(ctx(async () => ({ error: { code: "23505", message: "dup" } })), { title: "x" });
    expect(dup.taskId).toBe(deterministicId("e1:t"));
    await expect(DEFAULT_ACTIONS.create_task.run(ctx(async () => ({ error: { code: "23503", message: "fk" } })), { title: "x" }))
      .rejects.toBeInstanceOf(PermanentError);
    await expect(DEFAULT_ACTIONS.create_task.run(ctx(async () => ({ error: { code: "08006", message: "net" } })), { title: "x" }))
      .rejects.not.toBeInstanceOf(PermanentError);
  });
  it("rejects unknown parameters", () => {
    expect(DEFAULT_ACTIONS.create_task.params.safeParse({ title: "x", workspace_id: "other" }).success).toBe(false);
  });
});

describe("dispatch", () => {
  it("matches flat equality filters only", () => {
    expect(matchesTrigger({}, { a: 1 })).toBe(true);
    expect(matchesTrigger({ filter: { priority: "urgent" } }, { priority: "urgent", x: 1 })).toBe(true);
    expect(matchesTrigger({ filter: { priority: "urgent" } }, { priority: "low" })).toBe(false);
    expect(matchesTrigger({ filter: { missing: "x" } }, {})).toBe(false);
    expect(matchesTrigger({ filter: { a: { $ne: 1 } } }, { a: 2 })).toBe(false);   // malformed trigger never fires
    expect(matchesTrigger({ script: "x" }, {})).toBe(false);
  });

  function fakeClient(triggers: unknown[]) {
    const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is"]) chain[m] = () => chain;
    (chain as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: triggers, error: null });
    const client = {
      from: () => chain,
      rpc: async (fn: string, args: Record<string, unknown>) => { rpcs.push({ fn, args }); return { data: [{ execution_id: "x1", created: true }], error: null }; },
    } as unknown as SupabaseClient;
    return { client, rpcs };
  }

  it("fires only matching triggers, with a per-event idempotency key", async () => {
    const { client, rpcs } = fakeClient([
      { id: "t1", workflow_id: "f1", config: { filter: { priority: "urgent" } } },
      { id: "t2", workflow_id: "f2", config: { filter: { priority: "low" } } },
      { id: "t3", workflow_id: "f3", config: {} },
    ]);
    const out = await fireEvent(client, { kind: "task_created", workspaceId: "w1", eventId: "task-9", payload: { priority: "urgent" } });
    expect(out).toHaveLength(2);
    expect(rpcs.map((r) => r.args.p_idempotency_key)).toEqual(["event:task_created:task-9:t1", "event:task_created:task-9:t3"]);
    expect(rpcs[0].args.p_input).toEqual({ event: { priority: "urgent" } });
  });
  it("rejects non-event kinds and oversized payloads", async () => {
    const { client } = fakeClient([]);
    await expect(fireEvent(client, { kind: "webhook" as never, workspaceId: "w", eventId: "e", payload: {} })).rejects.toThrow();
    await expect(fireEvent(client, { kind: "task_created", workspaceId: "w", eventId: "e", payload: { big: "x".repeat(70_000) } })).rejects.toThrow(/too large/);
  });
  it("requires an idempotency key for manual runs and namespaces it", async () => {
    const { client, rpcs } = fakeClient([]);
    await expect(startManualExecution(client, "f1", { idempotencyKey: "" })).rejects.toThrow();
    await startManualExecution(client, "f1", { idempotencyKey: "abc" });
    expect(rpcs[0].args).toMatchObject({ p_workflow: "f1", p_trigger_kind: "manual", p_idempotency_key: "manual:abc" });
  });
});

describe("human approval gate", () => {
  const gated = (calls: Record<string, number>, outcome: { value: "wait" | "ok" | "reject" }): ActionRegistry => ({
    ...DEFAULT_ACTIONS,
    ask: { params: anyParams, run: async () => {
      calls.ask = (calls.ask ?? 0) + 1;
      if (outcome.value === "wait") throw new AwaitApprovalError("ap-1");
      if (outcome.value === "reject") throw new PermanentError("the owner rejected this output");
      return { text: "approved text" };
    } },
  });
  const flow = def([
    { key: "draft", action: "ask", params: {}, retry: { maxAttempts: 1 } },
    { key: "after", action: "log", params: { message: "got {{steps.draft.text}}" } },
  ]);

  it("parks the step and the execution, uses no retry, and runs nothing after the gate", async () => {
    const calls: Record<string, number> = {}; const outcome = { value: "wait" as const };
    const { store } = mk(flow);
    const r = await run(store, gated(calls, outcome as never));
    expect(r).toEqual({ status: "waiting_approval", step: "draft", approvalId: "ap-1" });
    expect(store.exec.status).toBe("waiting_approval");
    expect(store.steps.get("draft")!.status).toBe("waiting_approval");
    expect(store.steps.has("after")).toBe(false);
  });

  it("is not claimable while waiting, and resumes with the same attempt once the approval is decided", async () => {
    const calls: Record<string, number> = {}; const outcome: { value: "wait" | "ok" | "reject" } = { value: "wait" };
    const { store, clock } = mk(flow); const reg = gated(calls, outcome);
    await run(store, reg);
    expect((await run(store, reg)).status).toBe("not_claimed");          // nobody can run it before the decision
    outcome.value = "ok"; store.exec.status = "queued"; store.exec.run_after = clock.t;   // what settleRunForApproval does
    const r = await run(store, reg);
    expect(r.status).toBe("completed");
    expect(store.steps.get("draft")!.attempt).toBe(1);                   // maxAttempts is 1: a resume must not count as a retry
    expect(store.steps.get("after")!.status).toBe("succeeded");
  });

  it("fails the step permanently when the owner rejects", async () => {
    const calls: Record<string, number> = {}; const outcome: { value: "wait" | "ok" | "reject" } = { value: "wait" };
    const { store, clock } = mk(flow); const reg = gated(calls, outcome);
    await run(store, reg);
    outcome.value = "reject"; store.exec.status = "queued"; store.exec.run_after = clock.t;
    const r = await run(store, reg);
    expect(r.status).toBe("failed");
    expect(store.steps.get("after")).toBeUndefined();
  });
});
