import type { Task } from "./types";

const RANK = { urgent: 0, high: 1, medium: 2, low: 3 } as const;
export type PlanReason = "overdue" | "due_today" | "due_soon" | "in_progress";

export interface PlanItem { task: Task; minutes: number; reason: PlanReason }
export interface DayPlan { scheduled: PlanItem[]; deferred: PlanItem[]; usedMinutes: number; capacityMinutes: number }

/**
 * Rule-based daily plan: overdue → due today → due within `horizonDays` → already in progress,
 * then by priority and due date. Fills the day up to `capacityMinutes`; the rest is deferred.
 * Tasks without an estimate count as `defaultMinutes`. The first item is always scheduled so a
 * single long task never produces an empty plan. This is a suggestion — nothing is changed.
 */
export function planDay(tasks: Task[], today: string, opts: { capacityMinutes?: number; defaultMinutes?: number; horizonDays?: number } = {}): DayPlan {
  const capacity = opts.capacityMinutes ?? 360;
  const fallback = opts.defaultMinutes ?? 60;
  const horizon = new Date(today + "T00:00:00Z");
  horizon.setUTCDate(horizon.getUTCDate() + (opts.horizonDays ?? 3));
  const horizonIso = horizon.toISOString().slice(0, 10);

  const candidates: PlanItem[] = [];
  for (const t of tasks) {
    if (["completed", "invoiced", "paid", "cancelled"].includes(t.status)) continue;
    const minutes = Math.max(15, Math.round((t.est_minutes ?? fallback) * (1 - Math.min(t.progress, 90) / 100)));
    let reason: PlanReason | null = null;
    if (t.due_date && t.due_date < today) reason = "overdue";
    else if (t.due_date === today) reason = "due_today";
    else if (t.due_date && t.due_date <= horizonIso) reason = "due_soon";
    else if (t.status === "in_progress") reason = "in_progress";
    if (reason) candidates.push({ task: t, minutes, reason });
  }
  const order = { overdue: 0, due_today: 1, due_soon: 2, in_progress: 3 } as const;
  candidates.sort((a, b) =>
    order[a.reason] - order[b.reason] ||
    RANK[a.task.priority] - RANK[b.task.priority] ||
    (a.task.due_date ?? "9999").localeCompare(b.task.due_date ?? "9999"));

  const scheduled: PlanItem[] = [], deferred: PlanItem[] = [];
  let used = 0;
  for (const c of candidates) {
    if (scheduled.length === 0 || used + c.minutes <= capacity) { scheduled.push(c); used += c.minutes; }
    else deferred.push(c);
  }
  return { scheduled, deferred, usedMinutes: used, capacityMinutes: capacity };
}
