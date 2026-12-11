import { scheduleSchema, type Schedule } from "../schedule";
import { parseDefinition, type WorkflowDefinition } from "../schema";
import type { Group } from "../expr";
import type { Condition } from "../expr";
import type { ParamRegistry } from "../action-specs";
import { ACTION_PARAM_SPECS } from "../action-specs";
import type { TriggerKind } from "../types";
import {
  RETRY_DEFAULTS, emptyGraph, formatValue, parseValue,
  type ActionNode, type BranchNode, type BuilderGraph, type CondModel, type GraphNode, type Issue,
} from "./model";

const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

function leafOf(l: CondModel["leaves"][number]) {
  const v = parseValue(l.value);
  return l.op === "exists" || l.op === "not_exists" ? { ref: l.ref.trim(), op: l.op } : { ref: l.ref.trim(), op: l.op, value: v };
}

function groupOf(c: CondModel): Group {
  const leaves = c.leaves.map(leafOf);
  if (leaves.length === 1) return leaves[0] as Group;
  return (c.mode === "all" ? { all: leaves } : { any: leaves }) as Group;
}

/** The condition as the engine stores it. `negate` flips it: `not` wraps the group, and a stored `not` unwraps. */
export function condToDefinition(c: CondModel, flip = false): Condition {
  const g = groupOf(c);
  return c.negate !== flip ? { not: g } : g;
}

function condIssues(c: CondModel, nodeId: string, what: string): Issue[] {
  const out: Issue[] = [];
  if (c.leaves.length === 0) out.push({ severity: "error", nodeId, message: `${what}: add at least one comparison.` });
  c.leaves.forEach((l, i) => {
    if (!/^(input|steps)\.[A-Za-z0-9_.]+$/.test(l.ref.trim()) || l.ref.trim().endsWith(".")) {
      out.push({ severity: "error", nodeId, message: `${what}: comparison ${i + 1} needs a value path such as input.priority or steps.my_step.taskId.` });
    }
    if (!["exists", "not_exists"].includes(l.op) && l.value.trim() === "") {
      out.push({ severity: "error", nodeId, message: `${what}: comparison ${i + 1} needs a value to compare with.` });
    }
  });
  return out;
}

function stepOf(n: ActionNode, when: Condition | undefined, group?: string) {
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.params)) if (v.trim() !== "") params[k] = v;
  const retry = n.maxAttempts > 1
    ? { retry: { maxAttempts: n.maxAttempts, backoff: n.backoff, baseDelayMs: n.baseDelayMs, maxDelayMs: Math.max(n.maxDelayMs, n.baseDelayMs) } }
    : {};
  return {
    key: n.key, action: n.action, params, ...(when ? { when } : {}), ...(group ? { group } : {}), ...retry,
    timeoutMs: n.timeoutMs, onFailure: n.onFailure,
  };
}

export type Compiled = {
  definition: { schemaVersion: 1; steps: ReturnType<typeof stepOf>[] };
  trigger: { kind: TriggerKind; config: { filter?: Record<string, string | number | boolean>; schedule?: Schedule } };
  issues: Issue[];
  /** step key -> node id, so engine errors can be shown on the right node */
  keyToNode: Map<string, string>;
};

export function compileGraph(g: BuilderGraph): Compiled {
  const issues: Issue[] = [];
  const steps: ReturnType<typeof stepOf>[] = [];
  const keyToNode = new Map<string, string>();
  const seen = new Set<string>();

  const addAction = (n: ActionNode, when: Condition | undefined, group?: string) => {
    keyToNode.set(n.key, n.id);
    if (!KEY_RE.test(n.key)) issues.push({ severity: "error", nodeId: n.id, message: `Step key "${n.key}" must start with a lowercase letter and use only a-z, 0-9 and _ (max 40).` });
    if (seen.has(n.key)) issues.push({ severity: "error", nodeId: n.id, message: `Step key "${n.key}" is used twice.` });
    seen.add(n.key);
    if (n.when) issues.push(...condIssues(n.when, n.id, "Run-only-if"));
    steps.push(stepOf(n, when, group));
  };

  for (const n of g.nodes as GraphNode[]) {
    if (n.type === "action") { addAction(n, n.when ? condToDefinition(n.when) : undefined); continue; }
    const b: BranchNode = n;
    issues.push(...condIssues(b.cond, b.id, "Branch"));
    if (b.then.length + b.else.length === 0) {
      issues.push({ severity: "error", nodeId: b.id, message: "This branch has no steps. Add a step to a lane or remove the branch." });
      continue;
    }
    const gid = b.id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "br";
    for (const s of b.then) addAction(s, condToDefinition(b.cond), `${gid}:then`);
    for (const s of b.else) addAction(s, condToDefinition(b.cond, true), `${gid}:else`);
  }

  if (steps.length === 0) issues.push({ severity: "error", message: "Add at least one step." });

  const filter: Record<string, string | number | boolean> = {};
  for (const f of g.trigger.filter) {
    if (f.key.trim() === "") { issues.push({ severity: "error", nodeId: "trigger", message: "A trigger filter needs a field name." }); continue; }
    const v = parseValue(f.value);
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") filter[f.key.trim()] = v;
    else issues.push({ severity: "error", nodeId: "trigger", message: `Filter "${f.key}" must be text, a number, or true/false.` });
  }
  if (g.trigger.kind === "manual" && Object.keys(filter).length) {
    issues.push({ severity: "warning", nodeId: "trigger", message: "Filters have no effect on a manual trigger." });
  }

  let schedule: Schedule | undefined;
  if (g.trigger.kind === "schedule") {
    const sp = scheduleSchema.safeParse(g.trigger.schedule);
    if (sp.success) schedule = sp.data;
    else issues.push({ severity: "error", nodeId: "trigger", message: "Choose when this workflow should run (interval, daily or weekly)." });
  }
  const config: Compiled["trigger"]["config"] = { ...(Object.keys(filter).length ? { filter } : {}), ...(schedule ? { schedule } : {}) };
  return {
    definition: { schemaVersion: 1, steps }, trigger: { kind: g.trigger.kind, config },
    issues, keyToNode,
  };
}

/** Everything wrong with the graph: builder rules first, then the engine's own strict validation of the compiled definition. */
export function validateGraph(g: BuilderGraph, registry: ParamRegistry = ACTION_PARAM_SPECS): { issues: Issue[]; compiled: Compiled; definition?: WorkflowDefinition } {
  const compiled = compileGraph(g);
  const issues = [...compiled.issues];
  const parsed = parseDefinition(compiled.definition, registry);
  if (!parsed.ok) {
    for (const e of parsed.errors) {
      const key = e.match(/\(([a-z][a-z0-9_]*)\)/)?.[1];
      const nodeId = key ? compiled.keyToNode.get(key) : undefined;
      const raw = e.replace(/^steps\.\d+ \([a-z0-9_]+\)(\.params)?\.?:? ?/, "").replace(/^params\./, "");
      const msg = raw.replace(/^(\w+): Invalid input: expected \w+, received undefined$/, '"$1" is required.');
      // do not repeat what the builder already reported
      if (!issues.some((i) => i.nodeId === nodeId && e.includes("duplicate"))) issues.push({ severity: "error", nodeId, message: msg || e });
    }
  }
  return { issues, compiled, definition: parsed.ok ? parsed.definition : undefined };
}

// ------------------------------------------------------------------------------------------------------------
// definition -> graph
// ------------------------------------------------------------------------------------------------------------

type RawStep = WorkflowDefinition["steps"][number];

function modelOfGroup(g: Group, negate: boolean): CondModel {
  const leaves = "all" in g ? g.all : "any" in g ? g.any : [g];
  return {
    mode: "any" in g ? "any" : "all", negate,
    leaves: leaves.map((l) => ({ ref: l.ref, op: l.op, value: l.op === "exists" || l.op === "not_exists" ? "" : formatValue(l.value) })),
  };
}
export function condToModel(c: Condition): CondModel {
  return "not" in c ? modelOfGroup(c.not, true) : modelOfGroup(c, false);
}

function actionOf(s: RawStep, id: string, withWhen: boolean): ActionNode {
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.params ?? {})) params[k] = typeof v === "string" ? v : JSON.stringify(v);
  return {
    id, type: "action", key: s.key, action: s.action, params,
    ...(withWhen && s.when ? { when: condToModel(s.when as Condition) } : {}),
    onFailure: s.onFailure ?? RETRY_DEFAULTS.onFailure,
    maxAttempts: s.retry?.maxAttempts ?? RETRY_DEFAULTS.maxAttempts,
    backoff: s.retry?.backoff ?? RETRY_DEFAULTS.backoff,
    baseDelayMs: s.retry?.baseDelayMs ?? RETRY_DEFAULTS.baseDelayMs,
    maxDelayMs: s.retry?.maxDelayMs ?? RETRY_DEFAULTS.maxDelayMs,
    timeoutMs: s.timeoutMs ?? RETRY_DEFAULTS.timeoutMs,
  };
}

/** Build editor state from any valid stored definition (including ones not made with the builder). */
export function graphFromDefinition(def: WorkflowDefinition, trigger?: { kind: string; config?: unknown }): BuilderGraph {
  const g = emptyGraph();
  if (trigger) {
    g.trigger.kind = trigger.kind as TriggerKind;
    const f = (trigger.config as { filter?: Record<string, unknown> } | undefined)?.filter ?? {};
    g.trigger.filter = Object.entries(f).map(([key, v]) => ({ key, value: formatValue(v) }));
    const sp = scheduleSchema.safeParse((trigger.config as { schedule?: unknown } | undefined)?.schedule);
    if (sp.success) g.trigger.schedule = sp.data;
  }
  const counters: Record<string, number> = {};
  const used = new Set<string>();
  const nid = (p: string) => { let id: string; do { id = `${p}${(counters[p] = (counters[p] ?? 0) + 1)}`; } while (used.has(id)); used.add(id); return id; };
  // keep the stored branch id, so saving and re-opening a workflow never changes its definition
  const branchId = (gid: string) => { const base = /^[a-z]/.test(gid) ? gid : `b${gid}`; return used.has(base) ? nid("b") : (used.add(base), base); };
  let open: { gid: string; branch: BranchNode } | null = null;

  for (const s of def.steps as RawStep[]) {
    const m = s.group?.match(/^([a-z0-9]+):(then|else)$/);
    if (!m) { open = null; g.nodes.push(actionOf(s, nid("a"), true)); continue; }
    if (!open || open.gid !== m[1]) {
      const b: BranchNode = { id: branchId(m[1]), type: "branch", label: "Branch", cond: s.when ? condToModel(s.when as Condition) : { mode: "all", negate: false, leaves: [] }, then: [], else: [] };
      if (m[2] === "else" && s.when && "not" in s.when) b.cond = condToModel(s.when.not as Condition);        // else lane only: cond = what `not` wraps
      else if (m[2] === "else" && s.when) b.cond = { ...condToModel(s.when as Condition), negate: true };
      open = { gid: m[1], branch: b };
      g.nodes.push(b);
    }
    open.branch[m[2] as "then" | "else"].push(actionOf(s, nid("a"), false));
  }
  return g;
}
