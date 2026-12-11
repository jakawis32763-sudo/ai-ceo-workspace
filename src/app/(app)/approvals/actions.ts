"use server";

import { emitEvent } from "@/lib/workflows/events";
import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { randomUUID } from "node:crypto";
import { settleRunForApproval } from "@/lib/agents/orchestration/run-agent";
import { runExecution, supabaseStore } from "@/lib/workflows";
import type { FormState } from "@/lib/validation";

/**
 * An agent run behind this approval is released or closed; a workflow waiting on it continues (or fails the step).
 * Best effort: the decision itself is already saved and must never be undone by a failure here.
 */
async function continueAfterApproval(supabase: Awaited<ReturnType<typeof getAppContext>>["supabase"], approvalId: string, decision: "approved" | "rejected") {
  try {
    const settled = await settleRunForApproval(supabase, approvalId, decision);
    if (settled?.workflowExecutionId) {
      await runExecution(supabaseStore(supabase), settled.workflowExecutionId, { worker: `approval-${randomUUID()}`, supabase });
      revalidatePath("/workflows");
    }
  } catch (e) { console.error("[approvals] could not continue the agent run", e); }
}

/** Owner decision on an approval request. The database allows only owners/admins to decide, once. */
export async function decideApproval(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = String(fd.get("id"));
  const decision = String(fd.get("decision"));
  if (decision !== "approved" && decision !== "rejected" && decision !== "revision_requested") return { message: "Invalid decision." };
  const note = String(fd.get("note") ?? "").trim().slice(0, 600) || null;
  if (decision === "revision_requested" && !note) return { message: "Tell the agent what to change (write a note), then request the revision." };

  const { data, error } = await supabase.from("approval_requests")
    .update({ status: decision, decision_note: note }).eq("id", id).eq("status", "pending")
    .select("id,workspace_id,brand_id,task_id,kind,title,summary").maybeSingle();
  if (error) return dbError(error);
  if (!data) return { message: "This request was already decided, or you do not have permission to decide it." };

  // Revision: the same task goes back to the queue with the owner's note; the next result opens a NEW request linked to this one.
  if (decision === "revision_requested") {
    if (data.task_id) {
      const { data: t } = await supabase.from("agent_tasks").select("instruction").eq("id", data.task_id).maybeSingle();
      if (t) {
        await supabase.from("agent_tasks").update({
          status: "queued", error: null, finished_at: null,
          instruction: `${t.instruction}\n\nOwner asked for a revision: ${note}`.slice(0, 6000),
        }).eq("id", data.task_id);
      }
    }
    else {
      // A tracked agent run has no task to re-queue: a revision request closes it as rejected so nothing waits forever.
      await continueAfterApproval(supabase, id, "rejected");
    }
    revalidatePath("/approvals"); revalidatePath("/agents/tasks"); revalidatePath("/dashboard");
    return { ok: true, message: "Revision requested. Run the task again from Task plans." };
  }

  // An explicit decision on a post draft is real feedback: remember it for that brand (rule 2 in docs/04).
  if (data.brand_id && data.kind === "publish_post") {
    const approved = decision === "approved";
    const content = approved
      ? `Approved: ${data.title}. ${String(data.summary ?? "").slice(0, 300)}`.trim()
      : `Rejected: ${data.title}.${note ? ` Reason: ${note}` : ""}`;
    await supabase.from("memories").insert({
      workspace_id: data.workspace_id, brand_id: data.brand_id, category: approved ? "approved_content" : "rejected_content",
      content, source: approved ? "approval" : "rejection", source_ref: data.id, status: "approved",
    });
  }
  await continueAfterApproval(supabase, id, decision);
  await emitEvent(supabase, { kind: "approval_completed", workspaceId: data.workspace_id, eventId: id, payload: { id, kind: data.kind, status: decision, title: data.title } });
  revalidatePath("/approvals");
  revalidatePath("/agents/manager");
  revalidatePath("/memory");
  revalidatePath("/dashboard");
  return { ok: true, message: decision === "approved" ? "Approved." : "Rejected." };
}
