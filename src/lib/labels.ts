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

export const EVENT_KINDS: EventKind[] = ["meeting", "filming", "editing", "content", "publishing", "admin", "printing_3d", "payment", "personal", "other"];
export const eventKindLabel: Record<EventKind, string> = {
  meeting: "Client meeting", filming: "Filming", editing: "Editing", content: "Content production", publishing: "Social publishing",
  admin: "Administrative appointment", printing_3d: "3D printing", payment: "Payment due", personal: "Personal reminder", other: "Other",
};
export const EVENT_REPEATS: EventRepeat[] = ["none", "daily", "weekly", "monthly"];
export const eventRepeatLabel: Record<EventRepeat, string> = { none: "Does not repeat", daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
