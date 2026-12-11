import { createHash } from "node:crypto";
import { z } from "zod";
import { createTaskParams, logParams, runAgentParams } from "./action-specs";
import { getAgent } from "../agents/registry";
import { runAgent } from "../agents/orchestration/run-agent";
import type { Workspace } from "../types";
import { AwaitApprovalError, PermanentError, type ActionRegistry, type ActionSpec, type JsonObject } from "./types";

function defineAction<P>(spec: { params: z.ZodType<P>; run: (ctx: import("./types").ActionContext, p: P) => Promise<JsonObject> }): ActionSpec {
  return spec as unknown as ActionSpec;
}

/** Deterministic UUID for (execution, step): a retried or replayed step maps to the same row id. */
export function deterministicId(key: string): string {
  const h = createHash("sha256").update(key).digest("hex");
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

/**
 * Milestone 1 actions. Only actions that really run are registered: a definition naming anything
 * else (generate_content, send_notification, call_integration ...) is rejected when it is saved,
 * so a workflow can never claim an effect that does not happen. Later milestones add more.
 */
export const DEFAULT_ACTIONS: ActionRegistry = {
  log: defineAction({
    params: logParams,
    run: async (_ctx, p) => ({ message: p.message }),
  }),

  create_task: defineAction({
    params: createTaskParams,
    run: async (ctx, p) => {
      const id = deterministicId(ctx.idempotencyKey);
      const row = {
        id,
        workspace_id: ctx.workspaceId,
        title: p.title,
        description: p.description ?? null,
        project_id: p.projectId ?? null,
        priority: p.priority ?? "medium",
        due_date: p.dueDate ?? null,
      };
      const { error } = await ctx.supabase.from("tasks").insert(row);
      if (error && error.code !== "23505") {
        // 23505: this step already created the task on an earlier attempt -> success, no duplicate.
        const permanent = ["23503", "23514", "42501", "22P02", "23502"].includes(error.code ?? "");
        if (permanent) throw new PermanentError(`task was not created: ${error.message}`);
        throw new Error(`task insert failed: ${error.message}`);
      }
      return { taskId: id };
    },
  }),

  run_agent: defineAction({
    params: runAgentParams,
    run: async (ctx, p) => {
      const agent = getAgent(p.agent);
      if (!agent) throw new PermanentError(`unknown agent "${p.agent}"`);
      const { data: ws } = await ctx.supabase.from("workspaces").select("*").eq("id", ctx.workspaceId).maybeSingle();
      if (!ws) throw new PermanentError("workspace not found");
      const workspace = ws as Workspace;
      const { data: settings } = await ctx.supabase.from("agent_settings").select("*").eq("org_id", workspace.org_id).eq("agent_key", agent.key).maybeSingle();
      const out = await runAgent({
        supabase: ctx.supabase, orgId: workspace.org_id, workspace, agent, settings, instruction: p.instruction, source: "workflow",
        brandId: p.brandId ?? null, workflowExecutionId: ctx.executionId, stepKey: ctx.stepKey,
        // The attempt is part of the key: a retry after a failure is a new run, a resume after approval is the same run.
        idempotencyKey: `${ctx.idempotencyKey}:a${ctx.attempt}`,
      });
      switch (out.status) {
        case "succeeded": return { runId: out.runId, text: out.text.slice(0, 4000), approved: false };
        case "awaiting_approval": throw new AwaitApprovalError(out.approvalId, `waiting for the owner to approve ${agent.name}'s output`);
        case "rejected": throw new PermanentError(out.error);
        case "denied": throw new PermanentError(out.error);
        case "failed": if (out.retryable) throw new Error(out.error); throw new PermanentError(out.error);
      }
    },
  }),
};
