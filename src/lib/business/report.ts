import { summarizeLedger, type LedgerSummary } from "../finance";
import type { LedgerEntry, Workspace } from "../types";
import { BUSINESSES, businessKeyOf, readProfile, revenueTargetOf, type BusinessKey } from "./registry";

type Slim<T> = Partial<T> & { workspace_id: string };
export type ReportInput = {
  workspaces: (Workspace & { business_key?: string | null })[];
  projects: Slim<{ status: string; is_demo: boolean }>[];
  tasks: Slim<{ status: string; due_date: string | null; completed_at: string | null; is_demo: boolean }>[];
  ledger: LedgerEntry[];
  approvals: { workspace_id: string }[];
  agentRuns: { workspace_id: string; cost_thb: number | null; status: string }[];
  period: { start: string; end: string };
  today: string;
  includeDemo: boolean;
};

export type BusinessRow = {
  workspaceId: string; code: string; name: string; key: BusinessKey | null; consolidated: boolean; currency: string;
  openProjects: number; openTasks: number; overdueTasks: number; completedInPeriod: number;
  finance: LedgerSummary; pendingApprovals: number; agentRuns: number; aiCostThb: number;
  revenueTarget: number | null; targetPct: number | null;
};
export type ExecutiveReport = {
  period: { start: string; end: string }; rows: BusinessRow[];
  totals: { businesses: number; openProjects: number; openTasks: number; overdueTasks: number; completedInPeriod: number; income: number; expenses: number; net: number; received: number; outstanding: number; pendingApprovals: number; aiCostThb: number } | null;
  warnings: string[];
};

const DONE = new Set(["completed", "invoiced", "paid", "cancelled"]);
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Management summary. Every row is one business computed from that business's rows only (formal reports stay per workspace).
 * Totals add up only businesses flagged `consolidate`, and only when they share one currency.
 */
export function buildExecutiveReport(i: ReportInput): ExecutiveReport {
  const keep = <T extends { is_demo?: boolean }>(r: T) => i.includeDemo || !r.is_demo;
  const by = <T extends { workspace_id: string }>(rows: T[], id: string) => rows.filter((r) => r.workspace_id === id);
  const warnings: string[] = [];

  const rows: BusinessRow[] = i.workspaces.map((w) => {
    const key = businessKeyOf(w);
    const projects = by(i.projects, w.id).filter(keep), tasks = by(i.tasks, w.id).filter(keep);
    const open = tasks.filter((t) => !DONE.has(String(t.status)));
    const finance = summarizeLedger(by(i.ledger, w.id).filter(keep), i.period, i.today);
    const runs = by(i.agentRuns, w.id).filter((r) => r.status !== "denied");
    const target = revenueTargetOf(readProfile(w));
    return {
      workspaceId: w.id, code: w.code, name: w.name, key, consolidated: key ? BUSINESSES[key].consolidate : false, currency: w.currency,
      openProjects: projects.filter((p) => !DONE.has(String(p.status))).length,
      openTasks: open.length,
      overdueTasks: open.filter((t) => t.due_date && t.due_date < i.today).length,
      completedInPeriod: tasks.filter((t) => t.completed_at && t.completed_at.slice(0, 10) >= i.period.start && t.completed_at.slice(0, 10) <= i.period.end).length,
      finance, pendingApprovals: by(i.approvals, w.id).length,
      agentRuns: runs.length, aiCostThb: r2(runs.reduce((s, r) => s + Number(r.cost_thb ?? 0), 0)),
      revenueTarget: target, targetPct: target ? Math.round((finance.income / target) * 100) : null,
    };
  });

  const included = rows.filter((r) => r.consolidated);
  const currencies = new Set(included.map((r) => r.currency));
  let totals: ExecutiveReport["totals"] = null;
  if (included.length > 0 && currencies.size === 1) {
    const sum = (f: (r: BusinessRow) => number) => r2(included.reduce((s, r) => s + f(r), 0));
    totals = {
      businesses: included.length, openProjects: sum((r) => r.openProjects), openTasks: sum((r) => r.openTasks), overdueTasks: sum((r) => r.overdueTasks),
      completedInPeriod: sum((r) => r.completedInPeriod), income: sum((r) => r.finance.income), expenses: sum((r) => r.finance.expenses),
      net: sum((r) => r.finance.net), received: sum((r) => r.finance.received), outstanding: sum((r) => r.finance.outstanding),
      pendingApprovals: sum((r) => r.pendingApprovals), aiCostThb: sum((r) => r.aiCostThb),
    };
  } else if (currencies.size > 1) warnings.push("The businesses use different currencies, so money is not added together.");
  if (rows.some((r) => !r.consolidated)) warnings.push("Personal, company and studio workspaces are shown but not included in the totals.");
  if (rows.some((r) => r.finance.provisionalCount > 0)) warnings.push("Some figures include provisional entries.");
  return { period: i.period, rows, totals, warnings };
}
