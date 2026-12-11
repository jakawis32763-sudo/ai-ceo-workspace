import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { buildExecutiveReport } from "@/lib/business/report";
import { BUSINESSES } from "@/lib/business/registry";
import { bangkokDayStart } from "@/lib/agents/orchestration/run-agent";
import { addDays, money, monthRange, todayISO } from "@/lib/format";
import type { LedgerEntry } from "@/lib/types";
import { Badge, Card, Empty, PageHeader, Stat, WsTag } from "@/components/ui";

export const metadata = { title: "Executive Report" };

export default async function Reports({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { m } = await searchParams;
  const { supabase, workspaces, demoMode } = await getAppContext();
  const today = todayISO();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(m ?? "") ? (m as string) : today.slice(0, 7);
  const period = monthRange(`${month}-01`);
  const ids = workspaces.map((w) => w.id);
  const [{ data: projects }, { data: tasks }, { data: ledger }, { data: approvals }, { data: runs }] = await Promise.all([
    supabase.from("projects").select("workspace_id,status,is_demo").in("workspace_id", ids),
    supabase.from("tasks").select("workspace_id,status,due_date,completed_at,is_demo").in("workspace_id", ids),
    supabase.from("ledger_entries").select("*").in("workspace_id", ids).lte("document_date", period.end),
    supabase.from("approval_requests").select("workspace_id").in("workspace_id", ids).eq("status", "pending"),
    supabase.from("agent_runs").select("workspace_id,cost_thb,status").in("workspace_id", ids).gte("created_at", bangkokDayStart(new Date(`${period.start}T12:00:00Z`))).lt("created_at", bangkokDayStart(new Date(`${addDays(period.end, 1)}T12:00:00Z`))),
  ]);
  const rep = buildExecutiveReport({
    workspaces, projects: projects ?? [], tasks: tasks ?? [], ledger: (ledger ?? []) as LedgerEntry[], approvals: approvals ?? [],
    agentRuns: runs ?? [], period, today, includeDemo: demoMode,
  });
  const prev = (() => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const next = (() => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); })();
  const t = rep.totals;

  return (
    <>
      <PageHeader title="Executive Report" subtitle={`Management summary · ${month}`}
        actions={<><Link href={`/reports?m=${prev}`} className="btn-ghost">← {prev}</Link><Link href={`/reports?m=${next}`} className="btn-ghost">{next} →</Link></>} />
      {t ? (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={`Income (${t.businesses} businesses)`} value={money(t.income)} />
          <Stat label="Expenses" value={money(t.expenses)} />
          <Stat label="Net (pre-tax)" value={money(t.net)} tone={t.net < 0 ? "bad" : "default"} />
          <Stat label="Outstanding receivables" value={money(t.outstanding)} />
          <Stat label="Open projects" value={String(t.openProjects)} />
          <Stat label="Overdue tasks" value={String(t.overdueTasks)} tone={t.overdueTasks > 0 ? "warn" : "default"} />
          <Stat label="Pending approvals" value={String(t.pendingApprovals)} />
          <Stat label="AI cost" value={money(t.aiCostThb)} />
        </div>
      ) : <Empty>No business you can see is included in the totals.</Empty>}

      <div className="space-y-3">
        {rep.rows.map((r) => (
          <Card key={r.workspaceId} title={<span className="flex flex-wrap items-center gap-2"><WsTag code={r.code} />{r.key ? BUSINESSES[r.key].label : r.name}
            {r.consolidated ? <Badge tone="ok">in totals</Badge> : <Badge>separate</Badge>}</span>}
            action={<Link href={`/businesses/${r.code}`} className="text-xs text-lav-300 hover:underline">Manage</Link>}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              {[["Income", money(r.finance.income)], ["Expenses", money(r.finance.expenses)], ["Net", money(r.finance.net)], ["Received", money(r.finance.received)],
                ["Open projects", r.openProjects], ["Open tasks", r.openTasks], ["Overdue", r.overdueTasks], ["Done this month", r.completedInPeriod],
                ["Pending approvals", r.pendingApprovals], ["Agent runs", r.agentRuns], ["AI cost", money(r.aiCostThb)],
                ["Target", r.revenueTarget ? `${money(r.revenueTarget)} (${r.targetPct}%)` : "—"]].map(([k, v]) => (
                <div key={String(k)}><dt className="text-xs text-fog-400">{k}</dt><dd>{v}</dd></div>))}
            </dl>
          </Card>
        ))}
      </div>
      <ul className="mt-4 list-disc pl-5 text-xs text-fog-400">
        <li>Management view only. Formal accounting reports are produced per workspace and never combine businesses.</li>
        {rep.warnings.map((w) => <li key={w}>{w}</li>)}
      </ul>
    </>
  );
}
