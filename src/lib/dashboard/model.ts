import { addDays } from "../format";

/** Pure data shaping for the executive dashboard. Every function takes already-loaded rows and today's date; none reads the clock or the network. */

export type Severity = "critical" | "warn" | "info";
export type AttentionItem = { id: string; severity: Severity; title: string; detail: string; href: string; workspaceId?: string | null; at?: string | null };

type Row = { workspace_id: string };
export type AttentionInput = {
  today: string;
  overdueTasks: (Row & { id: string; title: string; due_date: string; priority?: string })[];
  pastDueProjects: (Row & { id: string; name: string; due_date: string })[];
  pendingApprovals: (Row & { id: string; title: string; created_at: string })[];
  failedExecutions: (Row & { id: string; workflow_id: string; error: string | null; created_at: string })[];
  waitingExecutions: (Row & { id: string; workflow_id: string; created_at: string })[];
  failedRuns: (Row & { id: string; agent_key: string; error: string | null; created_at: string; status: string })[];
  overdueReceivables: number;
  budget: { level: "ok" | "warn" | "restricted" | "stopped"; monthSpend: number; monthly: number } | null;
  pendingBrands: { id: string; workspace_id: string; name: string }[];
  workflowName: (id: string) => string;
  agentName: (key: string) => string;
};

const SEV: Record<Severity, number> = { critical: 0, warn: 1, info: 2 };
const days = (a: string, b: string) => Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Notifications derived from persisted rows: they disappear when the underlying problem is fixed, and nothing is invented. */
export function buildAttentionFeed(i: AttentionInput): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const t of i.overdueTasks.slice(0, 5)) {
    const d = days(t.due_date, i.today);
    out.push({ id: `task-${t.id}`, severity: t.priority === "urgent" || d >= 7 ? "critical" : "warn", title: t.title, detail: `Task overdue by ${plural(d, "day")}`, href: "/projects", workspaceId: t.workspace_id, at: t.due_date });
  }
  if (i.overdueTasks.length > 5) out.push({ id: "tasks-more", severity: "info", title: `${i.overdueTasks.length - 5} more overdue tasks`, detail: "Open Projects to see them all", href: "/projects" });
  for (const p of i.pastDueProjects.slice(0, 3)) {
    out.push({ id: `project-${p.id}`, severity: "warn", title: p.name, detail: `Project past due by ${plural(days(p.due_date, i.today), "day")}`, href: "/projects", workspaceId: p.workspace_id, at: p.due_date });
  }
  for (const a of i.pendingApprovals.slice(0, 5)) {
    const age = days(a.created_at.slice(0, 10), i.today);
    out.push({ id: `approval-${a.id}`, severity: age >= 3 ? "warn" : "info", title: a.title, detail: age === 0 ? "Waiting for your decision since today" : `Waiting for your decision for ${plural(age, "day")}`, href: "/approvals", workspaceId: a.workspace_id, at: a.created_at });
  }
  for (const e of i.failedExecutions.slice(0, 4)) {
    out.push({ id: `exec-${e.id}`, severity: "critical", title: `Workflow failed: ${i.workflowName(e.workflow_id)}`, detail: (e.error ?? "No error recorded").slice(0, 140), href: `/workflows/${e.workflow_id}`, workspaceId: e.workspace_id, at: e.created_at });
  }
  for (const e of i.waitingExecutions.slice(0, 3)) {
    out.push({ id: `wait-${e.id}`, severity: "info", title: `Workflow paused: ${i.workflowName(e.workflow_id)}`, detail: "Waiting for an approval before it continues", href: "/approvals", workspaceId: e.workspace_id, at: e.created_at });
  }
  for (const r of i.failedRuns.slice(0, 3)) {
    out.push({ id: `run-${r.id}`, severity: r.status === "denied" ? "info" : "warn", title: `${i.agentName(r.agent_key)} ${r.status === "denied" ? "was blocked" : "failed"}`, detail: (r.error ?? "No reason recorded").slice(0, 140), href: "/agents/manager", workspaceId: r.workspace_id, at: r.created_at });
  }
  if (i.overdueReceivables > 0) out.push({ id: "receivables", severity: "warn", title: "Overdue receivables", detail: `${Math.round(i.overdueReceivables).toLocaleString("en-US")} THB past due date`, href: "/finance" });
  if (i.budget && i.budget.level !== "ok") {
    const stopped = i.budget.level === "stopped";
    out.push({ id: "budget", severity: stopped ? "critical" : "warn", title: stopped ? "AI budget used up" : i.budget.level === "restricted" ? "AI budget is restricting usage" : "AI budget warning",
      detail: `${i.budget.monthSpend.toFixed(2)} of ${i.budget.monthly.toFixed(0)} THB used this month`, href: "/budget" });
  }
  for (const b of i.pendingBrands.slice(0, 2)) out.push({ id: `brand-${b.id}`, severity: "info", title: `${b.name} awaits confirmation`, detail: "Brand details need your confirmation", href: "/brands", workspaceId: b.workspace_id });
  return out.sort((a, b) => SEV[a.severity] - SEV[b.severity]);
}

// ---------------------------------------------------------------- analytics series

export type Money = { workspace_id: string; entry_type: string; status: string; gross_amount: number; document_date: string; is_demo?: boolean };
export type MonthPoint = { month: string; income: number; expenses: number };

const monthKey = (iso: string) => iso.slice(0, 7);
function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Last `count` months ending with today's month, oldest first. Documented gross amounts, cancelled excluded (same basis as the ledger summary). */
export function monthlySeries(entries: Money[], today: string, count = 6): MonthPoint[] {
  const end = monthKey(today);
  const months = Array.from({ length: count }, (_, k) => shiftMonth(end, k - (count - 1)));
  const pts = new Map(months.map((m) => [m, { month: m, income: 0, expenses: 0 }]));
  for (const e of entries) {
    if (e.status === "cancelled") continue;
    const p = pts.get(monthKey(e.document_date));
    if (!p) continue;
    if (e.entry_type === "income") p.income += Number(e.gross_amount); else p.expenses += Number(e.gross_amount);
  }
  return months.map((m) => { const p = pts.get(m)!; return { month: m, income: Math.round(p.income * 100) / 100, expenses: Math.round(p.expenses * 100) / 100 }; });
}

export type WeekPoint = { weekStart: string; completed: number };
const mondayOf = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); const back = (d.getUTCDay() + 6) % 7; return addDays(iso, -back); };

/** Tasks completed per week (Monday start), last `count` weeks including this one. */
export function weeklyCompleted(tasks: { completed_at: string | null; is_demo?: boolean }[], today: string, count = 8): WeekPoint[] {
  const thisWeek = mondayOf(today);
  const weeks = Array.from({ length: count }, (_, k) => addDays(thisWeek, -7 * (count - 1 - k)));
  const idx = new Map(weeks.map((w, k) => [w, k]));
  const out = weeks.map((w) => ({ weekStart: w, completed: 0 }));
  for (const t of tasks) {
    if (!t.completed_at) continue;
    const k = idx.get(mondayOf(t.completed_at.slice(0, 10)));
    if (k !== undefined) out[k].completed++;
  }
  return out;
}

// ---------------------------------------------------------------- monitoring

export type ExecStatus = "queued" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type WorkflowHealth = { counts: Record<ExecStatus, number>; total: number; failureRatePct: number | null; active: number };
export function workflowHealth(execs: { status: string }[]): WorkflowHealth {
  const counts: Record<ExecStatus, number> = { queued: 0, running: 0, waiting_approval: 0, completed: 0, failed: 0, cancelled: 0 };
  for (const e of execs) if (e.status in counts) counts[e.status as ExecStatus]++;
  const finished = counts.completed + counts.failed;
  return { counts, total: execs.length, failureRatePct: finished > 0 ? Math.round((counts.failed / finished) * 100) : null, active: counts.queued + counts.running + counts.waiting_approval };
}

export type AiActivity = { runs: number; byStatus: Record<string, number>; costThb: number; topAgents: { agent: string; runs: number; costThb: number }[] };
export function aiActivity(runs: { agent_key: string; status: string; cost_thb: number | null }[]): AiActivity {
  const byStatus: Record<string, number> = {}; const per = new Map<string, { runs: number; costThb: number }>(); let cost = 0;
  for (const r of runs) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    if (r.status === "denied") continue;
    const c = Number(r.cost_thb ?? 0); cost += c;
    const p = per.get(r.agent_key) ?? { runs: 0, costThb: 0 }; p.runs++; p.costThb += c; per.set(r.agent_key, p);
  }
  const topAgents = [...per.entries()].map(([agent, v]) => ({ agent, runs: v.runs, costThb: Math.round(v.costThb * 100) / 100 }))
    .sort((a, b) => b.runs - a.runs || b.costThb - a.costThb).slice(0, 5);
  return { runs: runs.length, byStatus, costThb: Math.round(cost * 100) / 100, topAgents };
}

/** "3 min ago" style label; falls back to the date after two days. */
export function ago(ts: string, now: Date): string {
  const s = Math.max(0, Math.round((now.getTime() - Date.parse(ts)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172_800) return "yesterday";
  return ts.slice(0, 10);
}
