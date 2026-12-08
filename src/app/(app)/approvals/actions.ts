"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import type { FormState } from "@/lib/validation";

/** Owner decision on an approval request. The database allows only owners/admins to decide, once. */
export async function decideApproval(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = String(fd.get("id"));
  const decision = String(fd.get("decision"));
  if (decision !== "approved" && decision !== "rejected") return { message: "Invalid decision." };
  const note = String(fd.get("note") ?? "").trim().slice(0, 600) || null;

  const { data, error } = await supabase.from("approval_requests")
    .update({ status: decision, decision_note: note }).eq("id", id).eq("status", "pending")
    .select("id,workspace_id,brand_id,kind,title,summary").maybeSingle();
  if (error) return dbError(error);
  if (!data) return { message: "This request was already decided, or you do not have permission to decide it." };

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
  revalidatePath("/approvals");
  revalidatePath("/memory");
  revalidatePath("/dashboard");
  return { ok: true, message: decision === "approved" ? "Approved." : "Rejected." };
}
