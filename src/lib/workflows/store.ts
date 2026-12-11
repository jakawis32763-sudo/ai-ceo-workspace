import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExecutionRow, ExecutionStatus, Json, StepRunRow, StepStatus } from "./types";

/** Persistence port. The runner only talks to this, so it is tested against an in-memory fake. */
export interface WorkflowStore {
  claim(executionId: string, worker: string, leaseSeconds: number): Promise<ExecutionRow | null>;
  loadDefinition(versionId: string): Promise<unknown>;
  listStepRuns(executionId: string): Promise<StepRunRow[]>;
  /** Insert or move to `running` (also used for the next attempt of a retried step). */
  startStep(e: ExecutionRow, s: { key: string; position: number; action: string; attempt: number; input: Json }): Promise<void>;
  finishStep(e: ExecutionRow, key: string, p: { status: StepStatus; output?: Json; error?: string; nextAttemptAt?: Date }): Promise<void>;
  /** False when the lease is gone (cancelled, expired, taken over): the worker must stop. */
  heartbeat(executionId: string, worker: string, leaseSeconds: number): Promise<boolean>;
  finishExecution(executionId: string, worker: string,
    p: { status: ExecutionStatus; output?: Json; error?: string; runAfter?: Date }): Promise<boolean>;
}

const cut = (s: string | undefined) => (s ? s.slice(0, 500) : null);

/** `system: true` is for the service-role client (tick / webhook): it claims through the service_role-only function, which has no per-user check. */
export function supabaseStore(supabase: SupabaseClient, opts: { system?: boolean } = {}): WorkflowStore {
  return {
    async claim(executionId, worker, leaseSeconds) {
      const { data, error } = await supabase.rpc(opts.system ? "system_claim_workflow_execution" : "claim_workflow_execution", {
        p_execution: executionId, p_worker: worker, p_lease_seconds: leaseSeconds,
      });
      if (error) throw new Error(`claim failed: ${error.message}`);
      const row = Array.isArray(data) ? data[0] : data;
      return row && row.id ? (row as ExecutionRow) : null;
    },

    async loadDefinition(versionId) {
      const { data, error } = await supabase.from("workflow_versions").select("definition").eq("id", versionId).single();
      if (error) throw new Error(`definition not found: ${error.message}`);
      return data.definition;
    },

    async listStepRuns(executionId) {
      const { data, error } = await supabase.from("workflow_step_runs")
        .select("step_key,position,action,status,attempt,output,error,next_attempt_at").eq("execution_id", executionId);
      if (error) throw new Error(`step runs unavailable: ${error.message}`);
      return (data ?? []) as StepRunRow[];
    },

    async startStep(e, s) {
      const { error } = await supabase.from("workflow_step_runs").upsert({
        workspace_id: e.workspace_id, execution_id: e.id, step_key: s.key, position: s.position, action: s.action,
        status: "running", attempt: s.attempt, input: s.input, error: null, next_attempt_at: null,
        started_at: new Date().toISOString(),
      }, { onConflict: "execution_id,step_key" });
      if (error) throw new Error(`could not record step start: ${error.message}`);
    },

    async finishStep(e, key, p) {
      const { error } = await supabase.from("workflow_step_runs").update({
        status: p.status, output: p.output ?? null, error: cut(p.error),
        next_attempt_at: p.nextAttemptAt?.toISOString() ?? null,
        finished_at: p.status === "retry_wait" ? null : new Date().toISOString(),
      }).eq("execution_id", e.id).eq("step_key", key);
      if (error) throw new Error(`could not record step result: ${error.message}`);
    },

    async heartbeat(executionId, worker, leaseSeconds) {
      const { data, error } = await supabase.from("workflow_executions")
        .update({ lease_until: new Date(Date.now() + leaseSeconds * 1000).toISOString() })
        .eq("id", executionId).eq("locked_by", worker).eq("status", "running").select("id");
      if (error) throw new Error(`heartbeat failed: ${error.message}`);
      return (data ?? []).length === 1;
    },

    async finishExecution(executionId, worker, p) {
      const patch: Record<string, unknown> = { status: p.status, output: p.output ?? null, error: cut(p.error) };
      if (p.status === "queued") {
        patch.run_after = (p.runAfter ?? new Date()).toISOString();
        patch.locked_by = null;
        patch.lease_until = null;
      }
      const { data, error } = await supabase.from("workflow_executions").update(patch)
        .eq("id", executionId).eq("locked_by", worker).eq("status", "running").select("id");
      if (error) throw new Error(`could not finish execution: ${error.message}`);
      return (data ?? []).length === 1;
    },
  };
}
