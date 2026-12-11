import { planTick, scheduleSchema } from "./schedule";

export type DueTrigger = { id: string; workflow_id: string; workspace_id: string; config: unknown; next_run_at: string | null };
export type OverdueTask = { id: string; workspace_id: string; project_id: string | null; title: string; priority: string; due_date: string };

/** Everything the worker needs from the outside world; the tick route supplies Supabase-backed versions. */
export type SchedulerPorts = {
  dueTriggers: (limit: number) => Promise<DueTrigger[]>;
  /** compare-and-set; false means another worker already moved this trigger */
  advance: (id: string, expected: string | null, next: Date, fired: boolean) => Promise<boolean>;
  enqueue: (a: { workflowId: string; triggerId: string; key: string; input: Record<string, unknown> }) => Promise<{ executionId: string; created: boolean }>;
  overdueTasks: (limit: number) => Promise<OverdueTask[]>;
  /** fire task_overdue triggers for one task; returns execution ids newly created */
  fireOverdue: (t: OverdueTask) => Promise<string[]>;
};

export type SchedulerResult = { initialised: number; fired: number; skipped: number; invalid: number; overdue: number; failed: number; executionIds: string[] };

export async function runScheduler(p: SchedulerPorts, now: Date, limit = 20): Promise<SchedulerResult> {
  const r: SchedulerResult = { initialised: 0, fired: 0, skipped: 0, invalid: 0, overdue: 0, failed: 0, executionIds: [] };
  for (const t of await p.dueTriggers(limit)) {
    const cfg = (t.config && typeof t.config === "object" ? (t.config as { schedule?: unknown }).schedule : undefined);
    const parsed = scheduleSchema.safeParse(cfg);
    if (!parsed.success) { r.invalid++; continue; }                             // a malformed schedule never fires
    const plan = planTick(parsed.data, t.next_run_at ? new Date(t.next_run_at) : null, now);
    // claim first: if another worker already advanced it, we must not fire
    if (!(await p.advance(t.id, t.next_run_at, plan.next, plan.fire))) { r.skipped++; continue; }
    if (!plan.fire || !plan.scheduled) { r.initialised++; continue; }
    const q = await p.enqueue({
      workflowId: t.workflow_id, triggerId: t.id, key: `schedule:${t.id}:${plan.scheduled.toISOString()}`,
      input: { schedule: { scheduledFor: plan.scheduled.toISOString() } },
    });
    r.fired++;
    if (q.created) r.executionIds.push(q.executionId);
  }
  for (const task of await p.overdueTasks(100)) {
    try {
      const ids = await p.fireOverdue(task);
      r.overdue += ids.length; r.executionIds.push(...ids);
    } catch { r.failed++; }                                                     // one bad task never blocks the others
  }
  return r;
}
