import type { EventKind, EventRepeat, BrandStatus, ClientStatus, EntryStatus, Priority, WorkStatus, WorkspaceKind } from "./types";

export const WORK_STATUSES: WorkStatus[] = [
  "new", "briefing", "planning", "in_progress", "review", "waiting_approval", "completed", "invoiced", "paid", "cancelled",
];
export const OPEN_STATUSES: WorkStatus[] = ["new", "briefing", "planning", "in_progress", "review", "waiting_approval"];
export const workStatusLabel: Record<WorkStatus, string> = {
  new: "New", briefing: "Briefing", planning: "Planning", in_progress: "In progress", review: "Review",
  waiting_approval: "Waiting approval", completed: "Completed", invoiced: "Invoiced", paid: "Paid", cancelled: "Cancelled",
};
export const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];
export const priorityLabel: Record<Priority, string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
export const CLIENT_STATUSES: ClientStatus[] = ["lead", "active", "paused", "former"];
export const clientStatusLabel: Record<ClientStatus, string> = { lead: "Lead", active: "Active", paused: "Paused", former: "Former" };
export const BRAND_STATUSES: BrandStatus[] = ["active", "inactive", "pending_confirmation", "archived"];
export const brandStatusLabel: Record<BrandStatus, string> = {
  active: "Active", inactive: "Inactive", pending_confirmation: "Pending confirmation", archived: "Archived",
};
export const entryStatusLabel: Record<EntryStatus, string> = { expected: "Expected", settled: "Settled", cancelled: "Cancelled" };
export const workspaceKindLabel: Record<WorkspaceKind, string> = {
  freelance: "Personal Freelance", studio_3d: "3D Studio", village_admin: "Village Administration", company: "Company",
};
// Client businesses share the freelance kind (same agents); only workspace A is the owner's own.
export function workspaceTypeLabel(w: { kind: WorkspaceKind; code: string }): string {
  return w.kind === "freelance" && w.code !== "A" ? "Client business" : workspaceKindLabel[w.kind];
}

export const EVENT_KINDS: EventKind[] = ["meeting", "filming", "editing", "content", "publishing", "admin", "printing_3d", "payment", "personal", "other"];
export const eventKindLabel: Record<EventKind, string> = {
  meeting: "Client meeting", filming: "Filming", editing: "Editing", content: "Content production", publishing: "Social publishing",
  admin: "Administrative appointment", printing_3d: "3D printing", payment: "Payment due", personal: "Personal reminder", other: "Other",
};
export const EVENT_REPEATS: EventRepeat[] = ["none", "daily", "weekly", "monthly"];
export const eventRepeatLabel: Record<EventRepeat, string> = { none: "Does not repeat", daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

// ---- Phase 3
import type { AgentTaskStatus, MemoryCategory, MemoryStatus } from "./types";
export const approvalKindLabel: Record<string, string> = {
  publish_post: "Publish a post", send_document: "Send a document", payment: "Make a payment", delete_record: "Delete a record",
  tax_submission: "Tax submission", sensitive_data: "Sensitive data", legal: "Legal / official document", other: "Other",
};
export const approvalKindHelp: Record<string, string> = {
  publish_post: "Approving means you are cleared to post it yourself. Automatic publishing arrives in Phase 5.",
  send_document: "Approving means you are cleared to send it yourself. Document sending arrives in Phase 4.",
  payment: "Approving records your decision only. No payment is made.",
  delete_record: "Approving records your decision only. Nothing is deleted automatically.",
  tax_submission: "Approving records your decision only. Nothing is filed; confirm with your accountant.",
  sensitive_data: "Approving records your decision only.",
  legal: "Approving records your decision only. Have it reviewed before it is used officially.",
  other: "Approving records your decision only.",
};
export const taskStatusLabel: Record<AgentTaskStatus, string> = {
  proposed: "Proposed", queued: "Approved · ready to run", running: "Running", succeeded: "Done", failed: "Failed", cancelled: "Cancelled",
};
export const MEMORY_CATEGORIES: MemoryCategory[] = [
  "owner_preference", "client_preference", "brand_guideline", "design_reference", "approved_content",
  "rejected_content", "editing_preference", "workflow_preference", "project_history", "business_rule",
];
export const memoryCategoryLabel: Record<MemoryCategory, string> = {
  owner_preference: "Owner preference", client_preference: "Client preference", brand_guideline: "Brand guideline",
  design_reference: "Design reference", approved_content: "Approved content", rejected_content: "Rejected content",
  editing_preference: "Editing preference", workflow_preference: "Workflow preference", project_history: "Project history",
  business_rule: "Business rule",
};
export const memoryStatusLabel: Record<MemoryStatus, string> = {
  proposed: "Proposed", approved: "Approved", rejected: "Rejected", retired: "Retired",
};
