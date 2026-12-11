import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_ACTIONS } from "./actions";
import { evalCondition, resolveRefs, type Condition, type Scope } from "./expr";
import { DEFAULT_RETRY, canRetry, nextDelayMs, type RetryPolicy } from "./retry";
import { parseDefinition, type StepDefinition } from "./schema";
import type { WorkflowStore } from "./store";
import {
  AwaitApprovalError, PermanentError, StepTimeoutError, type ActionRegistry, type ExecutionRow, type Json, type JsonObject, type StepRunRow,
} from "./types";

export type RunOptions = {
  worker: string;
  supabase: SupabaseClient;
  registry?: ActionRegistry;
  leaseSeconds?: number;
  now?: () => Date;
  rand?: () => number;
};

export type RunResult =
  | { status: "not_claimed" }
  | { status: "completed"; output: JsonObject }
  | { status: "failed"; error: string }
  | { status: "retry_scheduled"; runAfter: Date; step: string }
  | { status: "waiting_approval"; step: string; approvalId: string | null }
  | { status: "lease_lost" };

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { ac.abort(); reject(new StepTimeoutError(ms)); }, ms);
  });
  try { return await Promise.race([run(ac.signal), timeout]); } finally { clearTimeout(timer); }
}

/**
 * Runs one execution until it completes, fails, or must wait for a retry back-off.
 * Safe to call again at any time (cron tick, retry, crash recovery): finished steps are never re-run,
 * the database lease prevents two workers from running the same execution, and every external
 * effect gets a stable per-step idempotency key.
 */
export async function runExecution(store: WorkflowStore, executionId: string, opts: RunOptions): Promise<RunResult> {
  const registry = opts.registry ?? DEFAULT_ACTIONS;
  const lease = opts.leaseSeconds ?? 60;
  const now = opts.now ?? (() => new Date());
  const rand = opts.rand ?? Math.random;

  const exec = await store.claim(executionId, opts.worker, lease);
  if (!exec) return { status: "not_claimed" };

  const finish = async (p: Parameters<WorkflowStore["finishExecution"]>[2]): Promise<boolean> =>
    store.finishExecution(exec.id, opts.worker, p);
  const failRun = async (error: string): Promise<RunResult> =>
    (await finish({ status: "failed", error })) ? { status: "failed", error } : { status: "lease_lost" };

  let parsed;
  try { parsed = parseDefinition(await store.loadDefinition(exec.version_id), registry); }
  catch (e) { return failRun(`definition could not be loaded: ${msg(e)}`); }
  if (!parsed.ok) return failRun(`invalid definition: ${parsed.errors.slice(0, 3).join("; ")}`);
  const def = parsed.definition;

  const runs = new Map<string, StepRunRow>((await store.listStepRuns(exec.id)).map((r) => [r.step_key, r]));
  const scope: Scope = { input: exec.input, steps: {} };

  for (const [position, step] of def.steps.entries()) {
    if (now().getTime() >= new Date(exec.timeout_at).getTime()) return failRun("execution timed out");
    if (!(await store.heartbeat(exec.id, opts.worker, lease))) return { status: "lease_lost" };

    const prev = runs.get(step.key);
    if (prev && (prev.status === "succeeded" || prev.status === "skipped")) {
      scope.steps[step.key] = prev.output ?? undefined;     // replay after restart: reuse, never re-run
      continue;
    }
    if (prev?.status === "failed") {
      if (step.onFailure === "continue") { scope.steps[step.key] = { error: prev.error ?? "failed" }; continue; }
      return failRun(`step "${step.key}" failed: ${prev.error ?? "unknown error"}`);
    }

    if (step.when && !evalCondition(step.when as Condition, scope)) {
      await store.startStep(exec, { key: step.key, position, action: step.action, attempt: prev?.attempt ?? 1, input: null });
      await store.finishStep(exec, step.key, { status: "skipped", output: null });
      continue;
    }

    const policy: RetryPolicy = { ...DEFAULT_RETRY, ...(step.retry ?? {}) };
    if (prev?.status === "retry_wait" && prev.next_attempt_at && new Date(prev.next_attempt_at) > now()) {
      const runAfter = new Date(prev.next_attempt_at);
      return (await finish({ status: "queued", runAfter })) ? { status: "retry_scheduled", runAfter, step: step.key } : { status: "lease_lost" };
    }
    // `running` here means a previous worker died mid-step: that counts as an attempt.
    // A step parked for approval is resumed, not retried: it keeps its attempt number.
    const attempt = prev ? (prev.status === "waiting_approval" ? prev.attempt : prev.attempt + 1) : 1;
    if (attempt > policy.maxAttempts && prev) {
      const error = prev.error ?? "interrupted too many times";
      await store.finishStep(exec, step.key, { status: "failed", error });
      if (step.onFailure === "continue") { scope.steps[step.key] = { error }; continue; }
      return failRun(`step "${step.key}" failed: ${error}`);
    }

    const outcome = await runStep(store, exec, step, position, attempt, scope, registry, opts.supabase);
    if (outcome.kind === "ok") { scope.steps[step.key] = outcome.output; continue; }
    if (outcome.kind === "wait") {
      await store.finishStep(exec, step.key, { status: "waiting_approval" });
      return (await finish({ status: "waiting_approval" }))
        ? { status: "waiting_approval", step: step.key, approvalId: outcome.approvalId } : { status: "lease_lost" };
    }

    const retryable = !outcome.permanent && canRetry(policy, attempt);
    if (retryable) {
      const runAfter = new Date(now().getTime() + nextDelayMs(policy, attempt, rand));
      await store.finishStep(exec, step.key, { status: "retry_wait", error: outcome.error, nextAttemptAt: runAfter });
      return (await finish({ status: "queued", runAfter })) ? { status: "retry_scheduled", runAfter, step: step.key } : { status: "lease_lost" };
    }
    await store.finishStep(exec, step.key, { status: "failed", error: outcome.error });
    if (step.onFailure === "continue") { scope.steps[step.key] = { error: outcome.error }; continue; }
    return failRun(`step "${step.key}" failed: ${outcome.error}`);
  }

  const output: JsonObject = { steps: Object.fromEntries(Object.entries(scope.steps).filter(([, v]) => v !== undefined)) as JsonObject };
  return (await finish({ status: "completed", output })) ? { status: "completed", output } : { status: "lease_lost" };
}

type StepOutcome = { kind: "ok"; output: Json } | { kind: "wait"; approvalId: string | null } | { kind: "error"; error: string; permanent: boolean };

async function runStep(
  store: WorkflowStore, exec: ExecutionRow, step: StepDefinition, position: number, attempt: number,
  scope: Scope, registry: ActionRegistry, supabase: SupabaseClient,
): Promise<StepOutcome> {
  const spec = registry[step.action];
  if (!spec) return { kind: "error", error: `unknown action "${step.action}"`, permanent: true };

  const resolved = resolveRefs(step.params as Json, scope);
  const checked = spec.params.safeParse(resolved);
  if (!checked.success) {
    const error = `invalid parameters: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`;
    await store.startStep(exec, { key: step.key, position, action: step.action, attempt, input: null });
    return { kind: "error", error, permanent: true };
  }

  await store.startStep(exec, { key: step.key, position, action: step.action, attempt, input: resolved });
  try {
    const output = await withTimeout(step.timeoutMs, (signal) => spec.run({
      supabase,
      workspaceId: exec.workspace_id, executionId: exec.id, stepKey: step.key, attempt,
      idempotencyKey: `${exec.id}:${step.key}`, signal,
    }, checked.data));
    await store.finishStep(exec, step.key, { status: "succeeded", output });
    return { kind: "ok", output };
  } catch (e) {
    if (e instanceof AwaitApprovalError) return { kind: "wait", approvalId: e.approvalId };
    return { kind: "error", error: msg(e), permanent: e instanceof PermanentError };
  }
}
