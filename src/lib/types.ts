// Row types mirroring supabase/migrations. Regenerate with
// `npx supabase gen types typescript` once a project is linked.
export type WorkspaceKind = "freelance" | "studio_3d" | "village_admin" | "company";
export type BrandStatus = "active" | "inactive" | "pending_confirmation" | "archived";
export type ClientStatus = "lead" | "active" | "paused" | "former";
export type WorkStatus =
  | "new" | "briefing" | "planning" | "in_progress" | "review"
  | "waiting_approval" | "completed" | "invoiced" | "paid" | "cancelled";
export type Priority = "low" | "medium" | "high" | "urgent";
export type EntryType = "income" | "expense";
export type EntryStatus = "expected" | "settled" | "cancelled";

export type EventKind = "meeting" | "filming" | "editing" | "content" | "publishing" | "admin" | "printing_3d" | "payment" | "personal" | "other";
export type EventRepeat = "none" | "daily" | "weekly" | "monthly";
export interface CalendarEvent {
  id: string; workspace_id: string; brand_id: string | null; project_id: string | null; title: string;
  kind: EventKind; starts_at: string; ends_at: string | null; all_day: boolean; location: string | null;
  notes: string | null; repeat: EventRepeat; repeat_until: string | null; is_demo: boolean;
}
export interface Organization { id: string; name: string; owner_id: string; demo_mode: boolean }
export interface Workspace {
  id: string; org_id: string; kind: WorkspaceKind; code: string; name: string; name_th: string | null;
  legal_name: string | null; tax_id: string | null; address: string | null; phone: string | null;
  email: string | null; vat_registered: boolean; currency: string; is_active: boolean; sort_order: number;
  sensitive_data_enabled: boolean; settings: Record<string, unknown>; business_key?: string | null;
}
export interface Client {
  id: string; workspace_id: string; name: string; name_en: string | null; contact_name: string | null;
  phone: string | null; email: string | null; line_id: string | null; address: string | null;
  tax_id: string | null; notes: string | null; status: ClientStatus; is_demo: boolean; created_at: string;
}
export interface Brand {
  id: string; workspace_id: string; client_id: string | null; name: string; name_th: string | null;
  status: BrandStatus; description: string | null; colors: string[]; fonts: string[];
  tone_of_voice: string | null; target_audience: string | null; content_strategy: string | null;
  preferences: string | null; notes: string | null; is_demo: boolean; updated_at: string;
}
export interface Project {
  id: string; workspace_id: string; client_id: string | null; brand_id: string | null; name: string;
  description: string | null; status: WorkStatus; priority: Priority; start_date: string | null;
  due_date: string | null; budget: number | null; is_recurring: boolean; is_demo: boolean;
}
export interface Task {
  id: string; workspace_id: string; project_id: string | null; brand_id: string | null; title: string;
  status: WorkStatus; priority: Priority; due_date: string | null; est_minutes: number | null;
  progress: number; is_demo: boolean;
}
export interface LedgerEntry {
  id: string; workspace_id: string; entry_type: EntryType; status: EntryStatus; category: string;
  description: string; client_id: string | null; gross_amount: number; vat_amount: number;
  wht_amount: number; net_amount: number; document_date: string; due_date: string | null;
  settled_date: string | null; income_class: string | null; is_provisional: boolean; is_demo: boolean;
}
export interface RecurringItem {
  id: string; workspace_id: string; entry_type: EntryType; description: string; amount: number;
  wht_rate: number | null; is_provisional: boolean; is_active: boolean; starts_on: string; ends_on: string | null;
}
export interface ActivityRow {
  id: number; workspace_id: string | null; actor_kind: string; action: string; entity: string;
  summary: string | null; created_at: string;
}

// ---- Phase 3: agents, approvals, memory
export interface AgentSetting { org_id: string; agent_key: string; enabled: boolean; autonomy: number }
export interface Conversation {
  id: string; workspace_id: string; brand_id: string | null; agent_key: string; title: string; created_at: string; updated_at: string;
}
export interface ChatMessageRow {
  id: number; conversation_id: string; workspace_id: string; role: "user" | "assistant"; content: string;
  provider: string | null; model: string | null; created_at: string;
}
export type AgentTaskStatus = "proposed" | "queued" | "running" | "succeeded" | "failed" | "cancelled";
export interface AgentTask {
  id: string; workspace_id: string; brand_id: string | null; plan_id: string; position: number; agent_key: string;
  title: string; instruction: string; status: AgentTaskStatus; result: string | null; error: string | null;
  approval_kind: string | null; provider: string | null; model: string | null;
  created_at: string; started_at: string | null; finished_at: string | null;
}
export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled" | "revision_requested";
export interface ApprovalRequest {
  id: string; workspace_id: string; brand_id: string | null; task_id: string | null; kind: string; title: string;
  summary: string | null; payload: Record<string, unknown>; requested_by_agent: string | null; status: ApprovalStatus;
  decided_at: string | null; decision_note: string | null; created_at: string;
  revision_of: string | null; revision_no: number;
}
export type MemoryCategory =
  | "owner_preference" | "client_preference" | "brand_guideline" | "design_reference" | "approved_content"
  | "rejected_content" | "editing_preference" | "workflow_preference" | "project_history" | "business_rule";
export type MemoryStatus = "proposed" | "approved" | "rejected" | "retired";
export interface Memory {
  id: string; workspace_id: string; brand_id: string | null; client_id: string | null; category: MemoryCategory;
  content: string; source: string; confidence: number; status: MemoryStatus; created_at: string;
}
