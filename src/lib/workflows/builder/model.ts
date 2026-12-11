import type { Schedule } from "../schedule";
import type { ConditionOp } from "../expr";
import type { TriggerKind } from "../types";

/**
 * The editor's document. It is NOT what the engine runs: `compileGraph` turns it into a normal workflow
 * definition (steps with `when` conditions), and `graphFromDefinition` turns any definition back into it.
 * A "branch" is two lanes of steps guarded by a condition and its negation.
 */
export type CondLeaf = { ref: string; op: ConditionOp; value: string };
export type CondModel = { mode: "all" | "any"; negate: boolean; leaves: CondLeaf[] };

export type ActionNode = {
  id: string;
  type: "action";
  key: string;                         // step key; later steps reference {{steps.<key>.<field>}}
  action: string;
  params: Record<string, string>;
  when?: CondModel;                    // only used outside branch lanes
  onFailure: "fail" | "continue";
  maxAttempts: number;
  backoff: "fixed" | "exponential";
  baseDelayMs: number;
  maxDelayMs: number;
  timeoutMs: number;
};

export type BranchNode = {
  id: string;
  type: "branch";
  label: string;
  cond: CondModel;
  then: ActionNode[];
  else: ActionNode[];
};

export type GraphNode = ActionNode | BranchNode;
export type TriggerModel = { kind: TriggerKind; filter: { key: string; value: string }[]; schedule?: Schedule };
export type BuilderGraph = { version: 1; trigger: TriggerModel; nodes: GraphNode[] };

export type Issue = { severity: "error" | "warning"; nodeId?: string; message: string };

export const emptyCond = (): CondModel => ({ mode: "all", negate: false, leaves: [{ ref: "input.", op: "eq", value: "" }] });

export const emptyGraph = (): BuilderGraph => ({ version: 1, trigger: { kind: "manual", filter: [] }, nodes: [] });

export const RETRY_DEFAULTS = { onFailure: "fail", maxAttempts: 1, backoff: "exponential", baseDelayMs: 1000, maxDelayMs: 300_000, timeoutMs: 30_000 } as const;

/** Text typed in the editor -> JSON value: numbers, true/false/null and [..] arrays are parsed, everything else stays text. */
export function parseValue(text: string): string | number | boolean | null | unknown[] {
  const t = text.trim();
  if (t === "") return "";
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith("[") || (t.startsWith('"') && t.endsWith('"') && t.length >= 2)) {
    try { return JSON.parse(t); } catch { return text; }
  }
  return text;
}

/** Inverse of parseValue: strings that would be re-read as another type are shown quoted. */
export function formatValue(v: unknown): string {
  if (typeof v === "string") return typeof parseValue(v) === "string" && !v.startsWith("[") && !v.startsWith('"') ? v : JSON.stringify(v);
  return v === undefined ? "" : JSON.stringify(v);
}

export function allActionNodes(g: BuilderGraph): ActionNode[] {
  return g.nodes.flatMap((n) => (n.type === "action" ? [n] : [...n.then, ...n.else]));
}

export function findNode(g: BuilderGraph, id: string): GraphNode | undefined {
  for (const n of g.nodes) {
    if (n.id === id) return n;
    if (n.type === "branch") { const hit = [...n.then, ...n.else].find((x) => x.id === id); if (hit) return hit; }
  }
  return undefined;
}

/** Step keys that come before `nodeId` in execution order (what a reference may use). */
export function keysBefore(g: BuilderGraph, nodeId: string): ActionNode[] {
  const all = allActionNodes(g);
  const i = all.findIndex((n) => n.id === nodeId);
  if (i >= 0) return all.slice(0, i);
  const b = g.nodes.find((n) => n.id === nodeId);          // a branch: everything before its first step
  if (b?.type === "branch") {
    const first = [...b.then, ...b.else][0];
    const j = first ? all.findIndex((n) => n.id === first.id) : all.length;
    return all.slice(0, j < 0 ? all.length : j);
  }
  return all;
}
