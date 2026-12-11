import type { Json, JsonObject } from "./types";

/**
 * Data-only expressions. There is no eval, no function call and no code in workflow definitions:
 * a reference is a dotted path into { input, steps }, a condition is a fixed comparison.
 */
export type Scope = { input: JsonObject; steps: Record<string, Json | undefined> };

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const REF_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export function isSafePath(path: string): boolean {
  const parts = path.split(".");
  return parts.length > 0 && parts.every((p) => p.length > 0 && !FORBIDDEN.has(p));
}

export function getPath(scope: Scope, path: string): Json | undefined {
  if (!isSafePath(path)) return undefined;
  let cur: unknown = scope;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur as Json | undefined;
}

/** Every `{{path}}` found anywhere in a JSON value. */
export function collectRefs(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    for (const m of value.matchAll(REF_RE)) out.push(m[1]);
  } else if (Array.isArray(value)) {
    value.forEach((v) => collectRefs(v, out));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((v) => collectRefs(v, out));
  }
  return out;
}

/** A string that is exactly one reference keeps the referenced type; otherwise refs are stringified. */
export function resolveRefs(value: Json, scope: Scope): Json {
  if (typeof value === "string") {
    const whole = value.match(/^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/);
    if (whole) return getPath(scope, whole[1]) ?? null;
    return value.replace(REF_RE, (_, p: string) => {
      const v = getPath(scope, p);
      return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, scope));
  if (value && typeof value === "object") {
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(value)) {
      if (!FORBIDDEN.has(k)) out[k] = resolveRefs(v, scope);
    }
    return out;
  }
  return value;
}

export const CONDITION_OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "in", "contains", "exists", "not_exists"] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];
export type Leaf = { ref: string; op: ConditionOp; value?: Json };
export type Group = Leaf | { all: Leaf[] } | { any: Leaf[] };
export type Condition = Group | { not: Group };

export function evalLeaf(leaf: Leaf, scope: Scope): boolean {
  const actual = getPath(scope, leaf.ref);
  const want = leaf.value;
  switch (leaf.op) {
    case "exists": return actual !== undefined && actual !== null;
    case "not_exists": return actual === undefined || actual === null;
    case "eq": return JSON.stringify(actual) === JSON.stringify(want);
    case "neq": return JSON.stringify(actual) !== JSON.stringify(want);
    case "gt": case "gte": case "lt": case "lte": {
      if (typeof actual !== "number" || typeof want !== "number") return false;
      return leaf.op === "gt" ? actual > want : leaf.op === "gte" ? actual >= want : leaf.op === "lt" ? actual < want : actual <= want;
    }
    case "in": return Array.isArray(want) && want.some((w) => JSON.stringify(w) === JSON.stringify(actual));
    case "contains":
      if (typeof actual === "string" && typeof want === "string") return actual.includes(want);
      return Array.isArray(actual) && actual.some((a) => JSON.stringify(a) === JSON.stringify(want));
  }
}

export function evalCondition(c: Condition, scope: Scope): boolean {
  if ("not" in c) return !evalCondition(c.not, scope);
  if ("all" in c) return c.all.every((l) => evalLeaf(l, scope));
  if ("any" in c) return c.any.some((l) => evalLeaf(l, scope));
  return evalLeaf(c, scope);
}

/** Shown in previews where a value only exists once the workflow really runs (e.g. a created task's id). */
export const RUNTIME_PLACEHOLDER = "\u27e8set at run time\u27e9";
export type Tri = boolean | "unknown";

/** Three-valued evaluation for previews: a comparison on a run-time value is "unknown", never guessed. */
export function evalCondition3(c: Condition, scope: Scope): Tri {
  if ("not" in c) { const v = evalCondition3(c.not, scope); return v === "unknown" ? v : !v; }
  const leaves = "all" in c ? c.all : "any" in c ? c.any : null;
  if (!leaves) {
    const l = c as Leaf;
    return getPath(scope, l.ref) === RUNTIME_PLACEHOLDER ? "unknown" : evalLeaf(l, scope);
  }
  const vals = leaves.map((l) => evalCondition3(l, scope));
  if ("all" in c) return vals.includes(false) ? false : vals.includes("unknown") ? "unknown" : true;
  return vals.includes(true) ? true : vals.includes("unknown") ? "unknown" : false;
}
