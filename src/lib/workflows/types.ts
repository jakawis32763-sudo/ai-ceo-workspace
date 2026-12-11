import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export type ExecutionStatus = "queued" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type StepStatus = "running" | "retry_wait" | "waiting_approval" | "succeeded" | "failed" | "skipped";

export const TRIGGER_KINDS = [
  "manual", "schedule", "project_created", "task_created", "task_completed",
  "task_overdue", "approval_requested", "approval_completed", "webhook",
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

export type ExecutionRow = {
  id: string;
  workspace_id: string;
  workflow_id: string;
  version_id: string;
  trigger_kind: string;
  idempotency_key: string;
  status: ExecutionStatus;
  input: JsonObject;
  timeout_at: string;
  attempts: number;
};

export type StepRunRow = {
  step_key: string;
  position: number;
  action: string;
  status: StepStatus;
  attempt: number;
  output: Json | null;
  error: string | null;
  next_attempt_at: string | null;
};

/** What an action handler may use. It never receives the raw definition or other steps' secrets. */
export type ActionContext = {
  supabase: SupabaseClient;
  workspaceId: string;
  executionId: string;
  stepKey: string;
  attempt: number;
  /** Stable for every attempt of this step: use it to make side effects idempotent. */
  idempotencyKey: string;
  signal: AbortSignal;
};

export type ActionSpec = {
  params: z.ZodType<unknown>;
  run: (ctx: ActionContext, params: unknown) => Promise<JsonObject>;
};
export type ActionRegistry = Record<string, ActionSpec>;

/** Failures that must NOT be retried (bad parameters, forbidden, already-done conflicts). */
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentError";
  }
}
export class StepTimeoutError extends Error {
  constructor(ms: number) {
    super(`step timed out after ${ms} ms`);
    this.name = "StepTimeoutError";
  }
}
export class LeaseLostError extends Error {
  constructor() {
    super("execution lease was lost (cancelled, expired or taken over)");
    this.name = "LeaseLostError";
  }
}

/**
 * Thrown by an action that has produced something a human must approve first. The step parks in
 * `waiting_approval` (no retry, no attempt used); the execution resumes when the approval is decided.
 */
export class AwaitApprovalError extends Error {
  constructor(public readonly approvalId: string | null, message = "waiting for approval") {
    super(message);
    this.name = "AwaitApprovalError";
  }
}
