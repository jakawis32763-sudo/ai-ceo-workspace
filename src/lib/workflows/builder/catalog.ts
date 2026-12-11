import type { TriggerKind } from "../types";

export type FieldKind = "text" | "textarea" | "select" | "date";
export type FieldDef = { name: string; label: string; kind: FieldKind; required?: boolean; hint?: string; options?: { value: string; label: string }[]; max?: number };
export type ActionInfo = { label: string; description: string; fields: FieldDef[]; outputs: string[]; sideEffect: boolean };

/** What the editor offers. It must match the engine's registry: only actions that really run are listed. */
export const ACTION_CATALOG: Record<string, ActionInfo> = {
  log: {
    label: "Write log message",
    description: "Records a message in the run history. Safe for testing a flow: it changes nothing else.",
    fields: [{ name: "message", label: "Message", kind: "textarea", required: true, max: 500, hint: "Use {{input.field}} to include data." }],
    outputs: ["message"], sideEffect: false,
  },
  create_task: {
    label: "Create task",
    description: "Adds a task to the workflow's workspace. A retry never creates a second task.",
    fields: [
      { name: "title", label: "Title", kind: "text", required: true, max: 200 },
      { name: "description", label: "Description", kind: "textarea", max: 2000 },
      { name: "projectId", label: "Project id", kind: "text", hint: "Optional. A project id or a reference such as {{input.projectId}}." },
      { name: "priority", label: "Priority", kind: "select", options: [
        { value: "", label: "Default (medium)" }, { value: "low", label: "Low" }, { value: "medium", label: "Medium" },
        { value: "high", label: "High" }, { value: "urgent", label: "Urgent" }] },
      { name: "dueDate", label: "Due date", kind: "date", hint: "YYYY-MM-DD, or a reference." },
    ],
    outputs: ["taskId"], sideEffect: true,
  },
  run_agent: {
    label: "Run AI agent",
    description: "Asks an agent to draft or analyse something. It uses only the data the Agent Manager grants, stays inside its workspace and the AI budget, and anything that needs the owner pauses this flow until it is approved.",
    fields: [
      { name: "agent", label: "Agent key", kind: "text", required: true, max: 60, hint: "For example content_writer. See the Agent Manager for keys." },
      { name: "instruction", label: "Instruction", kind: "textarea", required: true, max: 4000, hint: "Use {{input.field}} to include data." },
      { name: "brandId", label: "Brand id", kind: "text", hint: "Optional. Gives the agent that brand's guidelines." },
    ],
    outputs: ["text", "runId"], sideEffect: true,
  },
};

export type TriggerInfo = { label: string; description: string; available: boolean; note?: string; sample: Record<string, unknown>; wired: boolean };

export const TRIGGER_CATALOG: Record<TriggerKind, TriggerInfo> = {
  manual: { label: "Manual", description: "Starts when someone presses Run.", available: true, wired: true, sample: {} },
  project_created: { label: "New project created", description: "A project was added.", available: true, wired: true, sample: { event: { id: "project-id", name: "Spring campaign", status: "new" } } },
  task_created: { label: "New task created", description: "A task was added.", available: true, wired: true, sample: { event: { id: "task-id", title: "Call client", priority: "urgent", projectId: "project-id" } } },
  task_completed: { label: "Task completed", description: "A task was marked completed.", available: true, wired: true, sample: { event: { id: "task-id", title: "Call client", priority: "high" } } },
  task_overdue: { label: "Task overdue", description: "A task passed its due date.", available: true, wired: true, sample: { event: { id: "task-id", title: "Send quote", priority: "high", dueDate: "2026-12-01" } } },
  approval_requested: { label: "Approval requested", description: "An agent asked for approval.", available: true, wired: true, sample: { event: { id: "approval-id", kind: "publish_post", title: "Fairy promo caption" } } },
  approval_completed: { label: "Approval completed", description: "An approval was decided.", available: true, wired: true, sample: { event: { id: "approval-id", kind: "publish_post", status: "approved" } } },
  schedule: { label: "Scheduled", description: "Runs on a timetable (Bangkok time).", available: true, wired: true, note: "Runs when the scheduled worker (/api/workflows/tick) is called; precision equals how often that is called.", sample: { schedule: { scheduledFor: "2026-12-14T02:00:00.000Z" } } },
  webhook: { label: "External webhook", description: "Runs when an outside system calls in.", available: false, wired: true, note: "Create the endpoint in Integrations; it runs the workflow directly.", sample: { webhook: { eventId: "evt-1", body: {} } } },
};

export const TRIGGER_ORDER: TriggerKind[] = ["manual", "project_created", "task_created", "task_completed", "task_overdue", "approval_requested", "approval_completed", "schedule", "webhook"];

export const OP_LABELS: Record<string, string> = {
  eq: "equals", neq: "does not equal", gt: "is greater than", gte: "is at least", lt: "is less than", lte: "is at most",
  in: "is one of (list)", contains: "contains", exists: "has a value", not_exists: "is empty",
};
