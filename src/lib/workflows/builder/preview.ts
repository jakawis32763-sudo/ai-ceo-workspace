import { ACTION_PARAM_SPECS, type ParamRegistry } from "../action-specs";
import { RUNTIME_PLACEHOLDER, evalCondition3, resolveRefs, type Condition, type Scope } from "../expr";
import type { WorkflowDefinition } from "../schema";
import type { Json, JsonObject } from "../types";

export type PreviewOutcome = "run" | "skip" | "maybe" | "invalid" | "not_reached";
export type PreviewStep = {
  key: string; action: string; position: number; outcome: PreviewOutcome;
  params: Json; problems: string[]; maxAttempts: number; timeoutMs: number; onFailure: "fail" | "continue";
  note?: string;
};
export type Preview = { steps: PreviewStep[]; stopsAt?: string; counts: Record<PreviewOutcome, number> };

/** What each action would hand to later steps. Real values only where they are known before running. */
function simulateOutput(action: string, params: JsonObject): JsonObject {
  if (action === "log") return { message: params.message ?? null };
  if (action === "create_task") return { taskId: RUNTIME_PLACEHOLDER };
  return {};
}

function valueAt(root: unknown, path: (string | number | symbol)[]): unknown {
  let cur = root;
  for (const p of path) { if (cur === null || typeof cur !== "object") return undefined; cur = (cur as Record<string, unknown>)[String(p)]; }
  return cur;
}
const hasPlaceholder = (v: unknown) => typeof v === "string" && v.includes(RUNTIME_PLACEHOLDER);

/**
 * Dry run: walks the definition exactly like the runner would (conditions, reference resolution, parameter validation)
 * but performs no actions and touches no data. Values that only exist after a real run are shown as unknown, never invented.
 */
export function previewDefinition(def: WorkflowDefinition, input: JsonObject, registry: ParamRegistry = ACTION_PARAM_SPECS): Preview {
  const scope: Scope = { input, steps: {} };
  const steps: PreviewStep[] = [];
  let stopsAt: string | undefined;

  for (const [position, s] of def.steps.entries()) {
    const base = { key: s.key, action: s.action, position, maxAttempts: s.retry?.maxAttempts ?? 1, timeoutMs: s.timeoutMs, onFailure: s.onFailure };
    if (stopsAt) { steps.push({ ...base, outcome: "not_reached", params: null, problems: [] }); continue; }

    let outcome: PreviewOutcome = "run";
    if (s.when) {
      const w = evalCondition3(s.when as Condition, scope);
      outcome = w === true ? "run" : w === false ? "skip" : "maybe";
    }
    if (outcome === "skip") { steps.push({ ...base, outcome, params: null, problems: [] }); continue; }

    const params = resolveRefs(s.params as Json, scope);
    const problems: string[] = [];
    const spec = registry[s.action];
    if (!spec) problems.push(`unknown action "${s.action}"`);
    else {
      const r = spec.params.safeParse(params);
      if (!r.success) {
        for (const i of r.error.issues) {
          if (hasPlaceholder(valueAt(params, i.path))) continue;            // cannot judge a value that does not exist yet
          problems.push(`${i.path.join(".") || "params"}: ${i.message}`);
        }
      }
    }
    if (problems.length) {
      outcome = "invalid";
      if (s.onFailure === "fail") stopsAt = s.key;
      else scope.steps[s.key] = { error: "failed" };
      steps.push({ ...base, outcome, params, problems });
      continue;
    }

    const out = simulateOutput(s.action, params as JsonObject);
    scope.steps[s.key] = outcome === "maybe"
      ? (Object.fromEntries(Object.keys(out).map((k) => [k, RUNTIME_PLACEHOLDER])) as JsonObject) : out;
    steps.push({ ...base, outcome, params, problems,
      note: outcome === "maybe" ? "Depends on a value that only exists while running." : undefined });
  }

  const counts: Record<PreviewOutcome, number> = { run: 0, skip: 0, maybe: 0, invalid: 0, not_reached: 0 };
  steps.forEach((s) => { counts[s.outcome]++; });
  return { steps, stopsAt, counts };
}
