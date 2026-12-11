import { describe, expect, it } from "vitest";
import { evalCondition, evalCondition3, parseDefinition, RUNTIME_PLACEHOLDER } from "../src/lib/workflows";
import {
  canonical, compileGraph, diffDefinitions, emptyGraph, flipLane, graphFromDefinition, graphSchema, insertNode, keysBefore,
  moveNode, newAction, newBranch, previewDefinition, removeNode, renameKey, updateNode, validateGraph,
  type BranchNode, type BuilderGraph, type CondModel,
} from "../src/lib/workflows/builder";

const cond = (ref: string, op: CondModel["leaves"][number]["op"], value = "", negate = false): CondModel =>
  ({ mode: "all", negate, leaves: [{ ref, op, value }] });

function sample(): BuilderGraph {
  let g = emptyGraph();
  const log = { ...newAction(g, "log"), params: { message: "Hello {{input.who}}" } };
  g = insertNode(g, { container: "root" }, 0, log);
  const br: BranchNode = { ...newBranch(g), cond: cond("input.priority", "eq", "urgent") };
  g = insertNode(g, { container: "root" }, 1, br);
  const t = { ...newAction(g, "create_task"), params: { title: "Urgent: {{input.who}}", priority: "urgent" } };
  g = insertNode(g, { container: br.id, lane: "then" }, 0, t);
  const e = { ...newAction(g, "log"), params: { message: "normal" } };
  g = insertNode(g, { container: br.id, lane: "else" }, 0, e);
  return g;
}

describe("engine additions", () => {
  it("accepts not-conditions and builder group metadata, still rejects junk", () => {
    const d = (extra: object) => ({ schemaVersion: 1, steps: [{ key: "a", action: "log", params: { message: "x" }, ...extra }] });
    expect(parseDefinition(d({ when: { not: { ref: "input.a", op: "eq", value: 1 } }, group: "b1:else" })).ok).toBe(true);
    expect(parseDefinition(d({ when: { not: { not: { ref: "input.a", op: "exists" } } } })).ok).toBe(false);
    expect(parseDefinition(d({ group: "bad group" })).ok).toBe(false);
    expect(parseDefinition(d({ when: { not: { ref: "secrets.x", op: "exists" } } })).ok).toBe(false);
  });
  it("evaluates not", () => {
    expect(evalCondition({ not: { ref: "input.a", op: "eq", value: 1 } }, { input: { a: 2 }, steps: {} })).toBe(true);
  });
  it("is three-valued for run-time values", () => {
    const scope = { input: {}, steps: { t: { taskId: RUNTIME_PLACEHOLDER } } };
    expect(evalCondition3({ ref: "steps.t.taskId", op: "exists" }, scope)).toBe("unknown");
    expect(evalCondition3({ not: { ref: "steps.t.taskId", op: "exists" } }, scope)).toBe("unknown");
    expect(evalCondition3({ all: [{ ref: "steps.t.taskId", op: "exists" }, { ref: "input.x", op: "exists" }] }, scope)).toBe(false);
    expect(evalCondition3({ any: [{ ref: "steps.t.taskId", op: "exists" }, { ref: "input.x", op: "not_exists" }] }, scope)).toBe(true);
  });
});

describe("compile / decompile", () => {
  it("compiles a branch into guarded steps the engine accepts", () => {
    const { definition, issues, trigger } = compileGraph(sample());
    expect(issues).toEqual([]);
    expect(trigger).toEqual({ kind: "manual", config: {} });
    expect(definition.steps.map((s) => [s.key, s.group])).toEqual([["log_1", undefined], ["create_task_1", "b1:then"], ["log_2", "b1:else"]]);
    expect(definition.steps[1].when).toEqual({ ref: "input.priority", op: "eq", value: "urgent" });
    expect(definition.steps[2].when).toEqual({ not: { ref: "input.priority", op: "eq", value: "urgent" } });
    expect(parseDefinition(definition).ok).toBe(true);
  });
  it("round-trips graph -> definition -> graph -> definition", () => {
    const first = compileGraph(sample()).definition;
    const parsed = parseDefinition(first);
    if (!parsed.ok) throw new Error("invalid");
    const back = graphFromDefinition(parsed.definition);
    expect(back.nodes.map((n) => n.type)).toEqual(["action", "branch"]);
    const b = back.nodes[1] as BranchNode;
    expect([b.then.length, b.else.length]).toEqual([1, 1]);
    expect(canonical(compileGraph(back).definition)).toBe(canonical(first));
  });
  it("handles a negated branch condition and an else-only branch", () => {
    let g = emptyGraph();
    const br: BranchNode = { ...newBranch(g), cond: cond("input.n", "gt", "5", true) };
    g = insertNode(g, { container: "root" }, 0, br);
    g = insertNode(g, { container: br.id, lane: "else" }, 0, { ...newAction(g, "log"), params: { message: "big" } });
    const def = compileGraph(g).definition;
    expect(def.steps[0].when).toEqual({ ref: "input.n", op: "gt", value: 5 });         // negate + flip cancel out
    const parsed = parseDefinition(def); if (!parsed.ok) throw new Error("invalid");
    const back = graphFromDefinition(parsed.definition);
    const bb = back.nodes[0] as BranchNode;
    expect(bb.cond.negate).toBe(true);
    expect(canonical(compileGraph(back).definition)).toBe(canonical(def));
  });
  it("types condition values: numbers, booleans, lists, text", () => {
    const g = sample();
    (g.nodes[1] as BranchNode).cond = { mode: "any", negate: false, leaves: [
      { ref: "input.n", op: "gte", value: "3" }, { ref: "input.ok", op: "eq", value: "true" }, { ref: "input.p", op: "in", value: '["a","b"]' }] };
    expect(compileGraph(g).definition.steps[1].when).toEqual({ any: [
      { ref: "input.n", op: "gte", value: 3 }, { ref: "input.ok", op: "eq", value: true }, { ref: "input.p", op: "in", value: ["a", "b"] }] });
  });
  it("loads definitions that were not made by the builder", () => {
    const parsed = parseDefinition({ schemaVersion: 1, steps: [
      { key: "a", action: "log", params: { message: "x" } },
      { key: "b", action: "log", params: { message: "y" }, when: { ref: "input.go", op: "eq", value: true }, retry: { maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 900 } }] });
    if (!parsed.ok) throw new Error("invalid");
    const g = graphFromDefinition(parsed.definition, { kind: "task_created", config: { filter: { priority: "urgent" } } });
    expect(g.trigger).toEqual({ kind: "task_created", filter: [{ key: "priority", value: "urgent" }] });
    expect(g.nodes[1]).toMatchObject({ type: "action", maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 900, when: { leaves: [{ ref: "input.go", op: "eq", value: "true" }] } });
    expect(compileGraph(g).trigger.config).toEqual({ filter: { priority: "urgent" } });
  });
});

describe("validation", () => {
  it("is clean for a good graph", () => {
    expect(validateGraph(sample()).issues).toEqual([]);
    expect(validateGraph(sample()).definition).toBeDefined();
  });
  it("reports problems on the node that causes them", () => {
    const g = sample();
    const t = (g.nodes[1] as BranchNode).then[0];
    t.params.title = "";                                                 // required by create_task
    const issues = validateGraph(g).issues;
    expect(issues.find((i) => i.nodeId === t.id)?.message).toBe('"title" is required.');
  });
  it("flags empty graphs, empty branches, bad keys, duplicate keys and missing comparisons", () => {
    expect(validateGraph(emptyGraph()).issues.map((i) => i.message)).toContain("Add at least one step.");
    let g = emptyGraph();
    const br = newBranch(g);
    g = insertNode(g, { container: "root" }, 0, br);
    expect(validateGraph(g).issues.some((i) => i.nodeId === br.id && /no steps/.test(i.message))).toBe(true);
    g = emptyGraph();
    const a = { ...newAction(g, "log"), params: { message: "x" }, key: "Bad-Key" };
    const b = { ...newAction(insertNode(g, { container: "root" }, 0, a), "log"), params: { message: "y" }, key: "Bad-Key" };
    g = insertNode(insertNode(g, { container: "root" }, 0, a), { container: "root" }, 1, b);
    expect(validateGraph(g).issues.filter((i) => /key/i.test(i.message)).length).toBeGreaterThanOrEqual(2);
    const g2 = sample(); (g2.nodes[1] as BranchNode).cond = cond("nonsense", "eq", "");
    const m = validateGraph(g2).issues.map((i) => i.message).join(" | ");
    expect(m).toMatch(/value path/); expect(m).toMatch(/needs a value/);
  });
  it("rejects references to later steps and unknown actions through the engine schema", () => {
    const g = sample();
    (g.nodes[0] as { params: Record<string, string> }).params.message = "{{steps.log_2.message}}";
    expect(validateGraph(g).issues.some((i) => /earlier step/.test(i.message))).toBe(true);
    const g2 = sample(); (g2.nodes[0] as { action: string }).action = "send_notification";
    expect(validateGraph(g2).issues.some((i) => /unknown or unavailable action/.test(i.message))).toBe(true);
  });
  it("warns about filters on manual triggers and rejects non-primitive filter values", () => {
    const g = sample(); g.trigger.filter = [{ key: "a", value: "1" }];
    expect(validateGraph(g).issues.some((i) => i.severity === "warning")).toBe(true);
    g.trigger = { kind: "task_created", filter: [{ key: "a", value: "[1]" }] };
    expect(validateGraph(g).issues.some((i) => i.severity === "error" && i.nodeId === "trigger")).toBe(true);
  });
});

describe("editing operations", () => {
  it("inserts, moves, flips lanes and removes without mutating the input", () => {
    const g = sample(); const snapshot = canonical(g);
    const moved = moveNode(g, "a1", 1);
    expect(moved.nodes.map((n) => n.id)).toEqual(["b1", "a1"]);
    expect(canonical(g)).toBe(snapshot);
    expect(moveNode(g, "a1", -1)).toEqual(g);                                         // already first
    const flipped = flipLane(g, "a2");
    expect((flipped.nodes[1] as BranchNode).then).toHaveLength(0);
    expect((flipped.nodes[1] as BranchNode).else).toHaveLength(2);
    expect(removeNode(g, "b1").nodes).toHaveLength(1);
    expect(removeNode(g, "a2").nodes[1]).toMatchObject({ then: [] });
  });
  it("refuses nested branches and gives unique ids and keys", () => {
    const g = sample();
    expect(() => insertNode(g, { container: "b1", lane: "then" }, 0, newBranch(g))).toThrow();
    const n = newAction(g, "log");
    expect(n.key).toBe("log_3");
    expect(g.nodes.flatMap((x) => (x.type === "action" ? [x.id] : [x.id, ...x.then.map((y) => y.id), ...x.else.map((y) => y.id)]))).not.toContain(n.id);
  });
  it("renaming a key rewrites references and conditions", () => {
    let g = sample();
    g = updateNode(g, "a1", { params: { message: "id: {{steps.create_task_1.taskId}}" } });
    g = updateNode(g, "b1", { cond: cond("steps.create_task_1.taskId", "exists") });
    const r = renameKey(g, "a2", "make_task");
    expect((r.nodes[0] as { params: Record<string, string> }).params.message).toBe("id: {{steps.make_task.taskId}}");
    expect((r.nodes[1] as BranchNode).cond.leaves[0].ref).toBe("steps.make_task.taskId");
    expect(renameKey(g, "a2", "create_task_10").nodes[0]).toMatchObject({ params: { message: "id: {{steps.create_task_10.taskId}}" } });
  });
  it("lists the steps a reference may use", () => {
    const g = sample();
    expect(keysBefore(g, "a1").map((n) => n.key)).toEqual([]);
    expect(keysBefore(g, "a3").map((n) => n.key)).toEqual(["log_1", "create_task_1"]);
  });
  it("validates untrusted documents", () => {
    expect(graphSchema.safeParse(sample()).success).toBe(true);
    expect(graphSchema.safeParse({ ...sample(), extra: 1 }).success).toBe(false);
    const dup = sample(); (dup.nodes[0] as { id: string }).id = "b1";
    expect(graphSchema.safeParse(dup).success).toBe(false);
    const big = sample(); (big.nodes[0] as { params: Record<string, string> }).params.message = "x".repeat(2001);
    expect(graphSchema.safeParse(big).success).toBe(false);
    const bad = sample(); bad.trigger.kind = "rm_rf" as never;
    expect(graphSchema.safeParse(bad).success).toBe(false);
  });
});

describe("execution preview", () => {
  const def = (g: BuilderGraph) => { const v = validateGraph(g); if (!v.definition) throw new Error(JSON.stringify(v.issues)); return v.definition; };
  it("shows which branch runs and resolves references without performing anything", () => {
    const p = previewDefinition(def(sample()), { who: "Fairy", priority: "urgent" });
    expect(p.steps.map((s) => s.outcome)).toEqual(["run", "run", "skip"]);
    expect(p.steps[0].params).toEqual({ message: "Hello Fairy" });
    expect(p.steps[1].params).toMatchObject({ title: "Urgent: Fairy", priority: "urgent" });
    const q = previewDefinition(def(sample()), { who: "Fairy", priority: "low" });
    expect(q.steps.map((s) => s.outcome)).toEqual(["run", "skip", "run"]);
  });
  it("marks steps that depend on run-time values as unknown instead of guessing", () => {
    let g = sample();
    g = insertNode(g, { container: "root" }, 2, { ...newAction(g, "log"), params: { message: "made {{steps.create_task_1.taskId}}" }, when: cond("steps.create_task_1.taskId", "exists") });
    const p = previewDefinition(def(g), { who: "x", priority: "urgent" });
    expect(p.steps[3].outcome).toBe("maybe");
    expect(p.steps[3].params).toEqual({ message: `made ${RUNTIME_PLACEHOLDER}` });
    expect(p.steps[3].problems).toEqual([]);
  });
  it("finds parameter problems the engine would hit and shows where the run would stop", () => {
    let g = emptyGraph();
    g = insertNode(g, { container: "root" }, 0, { ...newAction(g, "create_task"), params: { title: "{{input.title}}" } });
    g = insertNode(g, { container: "root" }, 1, { ...newAction(g, "log"), params: { message: "after" } });
    const p = previewDefinition(def(g), {});
    expect(p.steps[0].outcome).toBe("invalid");
    expect(p.steps[1].outcome).toBe("not_reached");
    expect(p.stopsAt).toBe("create_task_1");
    const cont = updateNode(g, "a1", { onFailure: "continue" });
    const q = previewDefinition(def(cont), {});
    expect(q.steps.map((s) => s.outcome)).toEqual(["invalid", "run"]);
    expect(q.stopsAt).toBeUndefined();
  });
  it("does not flag a project id that will come from a reference to a run-time value", () => {
    let g = emptyGraph();
    g = insertNode(g, { container: "root" }, 0, { ...newAction(g, "create_task"), params: { title: "A" } });
    g = insertNode(g, { container: "root" }, 1, { ...newAction(g, "create_task"), params: { title: "B", projectId: "{{steps.create_task_1.taskId}}" } });
    expect(previewDefinition(def(g), {}).steps.map((s) => s.outcome)).toEqual(["run", "run"]);
  });
});

describe("version diff", () => {
  it("reports added, removed, changed and moved steps", () => {
    const mk = (steps: object[]) => { const r = parseDefinition({ schemaVersion: 1, steps }); if (!r.ok) throw new Error("x"); return r.definition; };
    const s = (key: string, message: string) => ({ key, action: "log", params: { message } });
    const a = mk([s("one", "1"), s("two", "2"), s("three", "3")]);
    const b = mk([s("three", "3"), s("one", "changed"), s("four", "4")]);
    expect(diffDefinitions(a, b)).toEqual([
      { key: "three", kind: "moved" }, { key: "one", kind: "changed", fields: ["params"] }, { key: "four", kind: "added" }, { key: "two", kind: "removed" }]);
    expect(diffDefinitions(null, a).every((d) => d.kind === "added")).toBe(true);
    expect(canonical({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe(canonical({ a: [2, { d: 1 }], b: 1 }));
  });
});
