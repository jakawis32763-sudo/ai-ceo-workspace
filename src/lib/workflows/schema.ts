import { z } from "zod";
import { CONDITION_OPS, collectRefs, isSafePath } from "./expr";
import { ACTION_PARAM_SPECS, type ParamRegistry } from "./action-specs";

export const MAX_STEPS = 50;
export const MAX_DEFINITION_BYTES = 64 * 1024;
export const DEFAULT_EXECUTION_TIMEOUT_MS = 600_000;
export const DEFAULT_STEP_TIMEOUT_MS = 30_000;

const keyRe = /^[a-z][a-z0-9_]{0,39}$/;
const jsonValue: z.ZodType = z.lazy(() =>
  z.union([z.string().max(2000), z.number(), z.boolean(), z.null(), z.array(jsonValue).max(50), z.record(z.string(), jsonValue)]));

const leaf = z.strictObject({
  ref: z.string().max(200).refine(isSafePath, "unsafe reference path"),
  op: z.enum(CONDITION_OPS),
  value: jsonValue.optional(),
});
const group = z.union([leaf, z.strictObject({ all: z.array(leaf).min(1).max(10) }), z.strictObject({ any: z.array(leaf).min(1).max(10) })]);
const condition = z.union([group, z.strictObject({ not: group })]);

const retry = z.strictObject({
  maxAttempts: z.number().int().min(1).max(10).default(1),
  backoff: z.enum(["fixed", "exponential"]).default("exponential"),
  baseDelayMs: z.number().int().min(100).max(3_600_000).default(1000),
  maxDelayMs: z.number().int().min(100).max(3_600_000).default(300_000),
}).refine((r) => r.maxDelayMs >= r.baseDelayMs, "maxDelayMs must be >= baseDelayMs");

const step = z.strictObject({
  key: z.string().regex(keyRe, "step key: lowercase letters, digits, underscore"),
  action: z.string().min(1).max(60),
  params: z.record(z.string(), jsonValue).default({}),
  when: condition.optional(),
  /** Visual-builder metadata ("<branch id>:then|else"). The engine ignores it. */
  group: z.string().regex(/^[a-z0-9]{1,20}:(then|else)$/).optional(),
  retry: retry.optional(),
  timeoutMs: z.number().int().min(100).max(300_000).default(DEFAULT_STEP_TIMEOUT_MS),
  onFailure: z.enum(["fail", "continue"]).default("fail"),
});

const baseDefinition = z.strictObject({
  schemaVersion: z.literal(1),
  timeoutMs: z.number().int().min(1000).max(900_000).default(DEFAULT_EXECUTION_TIMEOUT_MS),
  steps: z.array(step).min(1).max(MAX_STEPS),
});

export type WorkflowDefinition = z.infer<typeof baseDefinition>;
export type StepDefinition = WorkflowDefinition["steps"][number];

function refTargetsOk(ref: string, earlier: Set<string>): boolean {
  const [root, second] = ref.split(".");
  if (root === "input") return true;
  if (root === "steps") return second !== undefined && earlier.has(second);
  return false;
}

/**
 * Strict validation of a stored/submitted definition: known actions only, parameters checked against each
 * action's schema (when they contain no references), references may only point at the input or at EARLIER steps.
 */
export function parseDefinition(raw: unknown, registry: ParamRegistry = ACTION_PARAM_SPECS):
  { ok: true; definition: WorkflowDefinition } | { ok: false; errors: string[] } {
  if (JSON.stringify(raw ?? null).length > MAX_DEFINITION_BYTES) return { ok: false, errors: ["definition is too large"] };
  const base = baseDefinition.safeParse(raw);
  if (!base.success) return { ok: false, errors: base.error.issues.map((i) => `${i.path.join(".") || "definition"}: ${i.message}`) };

  const errors: string[] = [];
  const seen = new Set<string>();
  for (const [i, s] of base.data.steps.entries()) {
    const at = `steps.${i} (${s.key})`;
    if (seen.has(s.key)) errors.push(`${at}: duplicate step key`);
    const spec = registry[s.action];
    if (!spec) errors.push(`${at}: unknown or unavailable action "${s.action}"`);
    const refs = [...collectRefs(s.params), ...(s.when ? whenRefs(s.when) : [])];
    for (const r of refs) {
      if (!isSafePath(r) || !refTargetsOk(r, seen)) errors.push(`${at}: reference "${r}" must point at input.* or an earlier step`);
    }
    if (spec && collectRefs(s.params).length === 0) {
      const p = spec.params.safeParse(s.params);
      if (!p.success) errors.push(...p.error.issues.map((x) => `${at}.params.${x.path.join(".")}: ${x.message}`));
    }
    seen.add(s.key);
  }
  return errors.length ? { ok: false, errors } : { ok: true, definition: base.data };
}

export function whenRefs(c: z.infer<typeof condition>): string[] {
  if ("not" in c) return whenRefs(c.not);
  const leaves = "all" in c ? c.all : "any" in c ? c.any : [c];
  return leaves.map((l) => l.ref);
}
