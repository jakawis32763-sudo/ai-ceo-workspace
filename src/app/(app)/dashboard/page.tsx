import Link from "next/link";
import { getAppContext, hideDemo } from "@/lib/context";
import { addDays, dateTime, money, monthRange, shortDate, todayISO } from "@/lib/format";
import { monthlyRecurringIncome, summarizeLedger } from "@/lib/finance";
import { buildCalendarItems } from "@/lib/calendar";
import { OPEN_STATUSES, priorityLabel, workStatusLabel } from "@/lib/labels";
import { NAV } from "@/lib/nav";
import type { ActivityRow, Brand, CalendarEvent, LedgerEntry, Project, RecurringItem, Task } from "@/lib/types";
import { loadBudget } from "@/lib/ai/ledger";
import { Badge, Card, DemoTag, Empty, ErrorNote, PageHeader, Stat, WsTag } from "@/components/ui";

export const metadata = { title: "CEO Dashboard" };

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 } as const;

export default async function Dashboard() {
  const ctx = await getAppContext();
  const { supabase, scopeIds, demoMode, wsById, scopedWorkspace, workspaces } = ctx;
  const today = todayISO();
  const month = monthRange(today);
  const demo = <Q,>(q: Q) => hideDemo(q, demoMode);

  const projectsQ = demo(supabase.from("projects").select("*")
    .in("workspace_id", scopeIds).in("status", OPEN_STATUSES));
  const tasksQ = demo(supabase.from("tasks").select("*")
    .in("workspace_id", scopeIds).in("status", OPEN_STATUSES)).order("due_date", { ascending: true, nullsFirst: false }).limit(200);
  const ledgerQ = demo(supabase.from("ledger_entries").select("*").in("workspace_id", scopeIds)
    .or(`document_date.gte.${month.start},settled_date.gte.${month.start},status.eq.expected`));
  const recurringQ = demo(supabase.from("recurring_items").select("*").in("workspace_id", scopeIds).eq("is_active", true));
  const eventsQ = demo(supabase.from("events").select("*").in("workspace_id", scopeIds).lte("starts_at", `${addDays(today, 7)}T23:59:59+07:00`));
  const brandsQ = supabase.from("brands").select("id,workspace_id,name,status").in("workspace_id", scopeIds).eq("status", "pending_confirmation");
  const activityQ = supabase.from("activity_log").select("id,workspace_id,actor_kind,action,entity,summary,created_at")
    .in("workspace_id", scopeIds).order("created_at", { ascending: false }).limit(8);

  // Pending approvals (table arrives with the Phase 3 migration; ignore errors until it is applied).
  const approvalsQ = supabase.from("approval_requests").select("id", { count: "exact", head: true })
    .in("workspace_id", scopeIds).eq("status", "pending");

  const decisionsQ = supabase.from("approval_requests").select("id,workspace_id,title,status,decided_at")
    .in("workspace_id", scopeIds).neq("status", "pending").not("decided_at", "is", null).order("decided_at", { ascending: false }).limit(6);

  const budgetP = loadBudget(supabase, ctx.org.id, today).catch(() => null);

  type Res = { data: unknown[] | null; error: { message: string } | null };
  const [projectsRes, tasksRes, ledgerRes, recurringRes, brandsRes, activityRes, eventsRes, approvalsRes, decisionsRes] = (await Promise.all([
    projectsQ, tasksQ, ledgerQ, recurringQ, brandsQ, activityQ, eventsQ, approvalsQ, decisionsQ,
  ])) as Res[];
  const budget = await budgetP;
  const pendingApprovals = (approvalsRes as unknown as { count: number | null; error: unknown }).error ? 0
    : (approvalsRes as unknown as { count: number | null }).count ?? 0;
  const firstError = [projectsRes, tasksRes, ledgerRes, recurringRes, brandsRes, activityRes, eventsRes].find((r) => r.error)?.error;

  const projects = (projectsRes.data ?? []) as Project[];
  const tasks = (tasksRes.data ?? []) as Task[];
  const ledger = (ledgerRes.data ?? []) as LedgerEntry[];
  const recurring = (recurringRes.data ?? []) as RecurringItem[];
  const pendingBrands = (brandsRes.data ?? []) as Pick<Brand, "id" | "workspace_id" | "name">[];
  const activity = (activityRes.data ?? []) as ActivityRow[];

  const decisions = (decisionsRes.data ?? []) as { id: string; workspace_id: string; title: string; status: string; decided_at: string }[];
  const upcoming = buildCalendarItems({ events: (eventsRes.data ?? []) as CalendarEvent[], tasks: [], projects: [], ledger: [], from: today, to: addDays(today, 7) });
  const dueToday = tasks.filter((t) => t.due_date === today);
  const overdue = tasks.filter((t) => t.due_date && t.due_date < today);
  const delayedProjects = projects.filter((p) => p.due_date && p.due_date < today);
  const deadlines = [
    ...tasks.map((t) => ({ id: t.id, ws: t.workspace_id, title: t.title, due: t.due_date, kind: "Task" })),
    ...projects.map((p) => ({ id: p.id, ws: p.workspace_id, title: p.name, due: p.due_date, kind: "Project" })),
  ].filter((d): d is typeof d & { due: string } => !!d.due && d.due >= today)
    .sort((a, b) => a.due.localeCompare(b.due)).slice(0, 7);
  const fin = summarizeLedger(ledger, month, today);
  const mrr = monthlyRecurringIncome(recurring, today);

  // Rule-based daily focus: overdue first, then due soon, by priority.
  const focus = tasks
    .filter((t) => t.due_date && t.due_date <= addDays(today, 3))
    .sort((a, b) => (a.due_date! < b.due_date! ? -1 : a.due_date! > b.due_date! ? 1 : PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]))
    .slice(0, 7);
  const focusMinutes = focus.reduce((s, t) => s + (t.est_minutes ?? 0), 0);

  // Management summary per workspace (never merged into one formal statement).
  const perWs = (scopedWorkspace ? [scopedWorkspace] : workspaces).map((w) => ({
    w, s: summarizeLedger(ledger.filter((e) => e.workspace_id === w.id), month, today),
  }));

  const monthLabel = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month.start + "T00:00:00Z"));
  const planned = NAV.filter((n) => ["agents", "social", "studio", "admin", "tax"].includes(n.key));

  return (
    <>
      <PageHeader
        title="CEO Dashboard"
        subtitle={<>{scopedWorkspace ? `${scopedWorkspace.code} · ${scopedWorkspace.name}` : "All businesses"} · {shortDate(today)} · {monthLabel}</>}
        actions={<><Link href="/projects#new-task" className="btn-ghost">+ Task</Link><Link href="/finance#new-entry" className="btn-primary">+ Ledger entry</Link></>}
      />

      {firstError && <div className="mb-4"><ErrorNote>Some data could not be loaded: {firstError.message}</ErrorNote></div>}

      <Card className="mb-6" title="Today's briefing" action={<span className="text-[11px] text-fog-400">rule-based summary</span>}>
        <p className="text-sm leading-relaxed text-fog-300">
          {dueToday.length === 0 && overdue.length === 0
            ? "No tasks are due today and nothing is overdue."
            : <>You have <b className="text-fog-100">{dueToday.length}</b> task{dueToday.length === 1 ? "" : "s"} due today
              {overdue.length > 0 && <> and <b className="text-bad">{overdue.length} overdue</b></>}.</>}
          {" "}{delayedProjects.length > 0 && <><b className="text-warn">{delayedProjects.length}</b> project{delayedProjects.length === 1 ? " is" : "s are"} past due. </>}
          {fin.overdueReceivables > 0 && <>Overdue receivables: <b className="text-warn">{money(fin.overdueReceivables)}</b>. </>}
          {pendingApprovals > 0 && <><Link href="/approvals" className="text-lav-400 underline"><b>{pendingApprovals}</b> approval{pendingApprovals === 1 ? "" : "s"} waiting for your decision</Link>. </>}
          {pendingBrands.length > 0 && <>{pendingBrands.map((b) => b.name).join(", ")} still awaits your confirmation.</>}
        </p>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Businesses" value={scopedWorkspace ? 1 : workspaces.length} hint="workspaces in view" />
        <Stat label="Pending tasks" value={tasks.length >= 200 ? "200+" : tasks.length} href="/projects" hint="open, not finished" />
        <Stat label="Active projects" value={projects.length} hint={delayedProjects.length ? `${delayedProjects.length} past due` : "none past due"} href="/projects" tone={delayedProjects.length ? "warn" : "default"} />
        <Stat label="Pending approvals" value={pendingApprovals} href="/approvals" tone={pendingApprovals ? "warn" : "default"} hint="AI work waiting for you" />
        <Stat label="AI spend this month" value={budget && !budget.unreadable ? `฿${budget.spend.month.toFixed(2)}` : "—"} href="/budget"
          tone={budget && budget.spend.month >= budget.settings.monthly * budget.settings.warnPct / 100 ? "warn" : "default"}
          hint={budget ? `of ฿${budget.settings.monthly.toFixed(0)} budget` : "budget not available"} />
        <Stat label="Tasks due today" value={dueToday.length} href="/projects" />
        <Stat label="Overdue tasks" value={overdue.length} tone={overdue.length ? "bad" : "default"} href="/projects" />
        <Stat label="Appointments · next 7 days" value={upcoming.length} href="/calendar" hint={upcoming[0] ? `next: ${shortDate(upcoming[0].date)} ${upcoming[0].time ?? ""} ${upcoming[0].title}` : "none scheduled"} />
        <Stat label="Income this month" value={money(fin.income)} hint={`received ${money(fin.received)}`} href="/finance" />
        <Stat label="Expenses this month" value={money(fin.expenses)} href="/finance" />
        <Stat label="Net (management view)" value={money(fin.net)} tone={fin.net < 0 ? "bad" : "ok"} hint="before tax · not a P&L statement" />
        <Stat label="Outstanding receivables" value={money(fin.outstanding)} tone={fin.overdueReceivables ? "warn" : "default"}
          hint={fin.overdueReceivables ? `${money(fin.overdueReceivables)} overdue` : "invoices module: Phase 4"} href="/finance" />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Daily focus — next 3 days" action={focusMinutes > 0 && <span className="text-xs text-fog-400">≈ {Math.round(focusMinutes / 6) / 10} h estimated</span>}>
          {focus.length === 0 ? (
            <Empty action={<Link href="/projects#new-task" className="btn-ghost">Add a task</Link>}>Nothing due in the next three days.</Empty>
          ) : (
            <ul className="divide-y divide-ink-800">
              {focus.map((t) => {
                const late = t.due_date! < today;
                return (
                  <li key={t.id} className="flex items-center gap-3 py-2.5">
                    <WsTag code={wsById.get(t.workspace_id)?.code ?? "?"} name={wsById.get(t.workspace_id)?.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{t.title} {t.is_demo && <DemoTag />}</p>
                      <p className="text-xs text-fog-400">{workStatusLabel[t.status]} · {priorityLabel[t.priority]}{t.est_minutes ? ` · ${t.est_minutes} min` : ""}</p>
                    </div>
                    <span className={late ? "text-xs text-bad" : t.due_date === today ? "text-xs text-warn" : "text-xs text-fog-400"}>
                      {late ? "Overdue · " : ""}{shortDate(t.due_date)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Recurring income" action={<Link href="/finance" className="text-xs text-lav-400 hover:underline">Ledger</Link>}>
          <p className="text-2xl font-semibold tabular-nums">{money(mrr.total)}<span className="text-sm font-normal text-fog-400"> / month</span></p>
          {mrr.provisional > 0 && <p className="mt-1 text-xs text-warn">{money(mrr.provisional)} is provisional — confirm actual payments in the ledger.</p>}
          <ul className="mt-3 space-y-1.5 text-sm">
            {recurring.filter((r) => r.entry_type === "income").map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2"><WsTag code={wsById.get(r.workspace_id)?.code ?? "?"} /><span className="truncate text-fog-300">{r.description}</span></span>
                <span className="tabular-nums">{money(r.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={`Management summary by workspace · ${monthLabel}`}
          action={<span className="text-[11px] text-fog-400">separate ledgers · not a formal accounting report</span>}>
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead><tr className="border-b border-ink-800">
                <th className="table-head px-1 py-2">Workspace</th><th className="table-head px-1 py-2 text-right">Income</th>
                <th className="table-head px-1 py-2 text-right">Expenses</th><th className="table-head px-1 py-2 text-right">Net</th>
                <th className="table-head px-1 py-2 text-right">WHT withheld</th><th className="table-head px-1 py-2 text-right">Outstanding</th>
              </tr></thead>
              <tbody className="tabular-nums">
                {perWs.map(({ w, s }) => (
                  <tr key={w.id} className="border-b border-ink-800/60 last:border-0">
                    <td className="px-1 py-2"><span className="flex items-center gap-2"><WsTag code={w.code} /><span className="truncate">{w.name}</span></span></td>
                    <td className="px-1 py-2 text-right">{money(s.income)}</td>
                    <td className="px-1 py-2 text-right">{money(s.expenses)}</td>
                    <td className={`px-1 py-2 text-right ${s.net < 0 ? "text-bad" : ""}`}>{money(s.net)}</td>
                    <td className="px-1 py-2 text-right text-fog-400">{money(s.whtWithheld)}</td>
                    <td className="px-1 py-2 text-right">{money(s.outstanding)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Recent activity">
          {activity.length === 0 ? <Empty>No activity yet.</Empty> : (
            <ul className="space-y-2.5">
              {activity.map((a) => (
                <li key={a.id} className="text-sm">
                  <p className="truncate"><span className="text-fog-400">{a.action}</span> {a.entity.replace("_", " ")} · <span className="text-fog-300">{a.summary ?? "—"}</span></p>
                  <p className="text-[11px] text-fog-400">{a.actor_kind} · {dateTime(a.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Upcoming deadlines">
          {deadlines.length === 0 ? <Empty>No upcoming deadlines.</Empty> : (
            <ul className="divide-y divide-ink-800">
              {deadlines.map((d) => (
                <li key={`${d.kind}-${d.id}`} className="flex items-center gap-2 py-2 text-sm">
                  <WsTag code={wsById.get(d.ws)?.code ?? "?"} />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                  <Badge>{d.kind}</Badge>
                  <span className="text-xs text-fog-400">{shortDate(d.due)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent decisions" action={<Link href="/approvals" className="text-xs text-lav-400 hover:underline">Approval Center</Link>}>
          {decisions.length === 0 ? <Empty>No decisions yet.</Empty> : (
            <ul className="divide-y divide-ink-800">
              {decisions.map((d) => (
                <li key={d.id} className="flex items-center gap-2 py-2 text-sm">
                  <WsTag code={wsById.get(d.workspace_id)?.code ?? "?"} />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                  <Badge tone={d.status === "approved" ? "ok" : d.status === "revision_requested" ? "warn" : "bad"}>{d.status.replace("_", " ")}</Badge>
                  <span className="text-xs text-fog-400">{dateTime(d.decided_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-4" title="Modules on the roadmap" action={<span className="text-[11px] text-fog-400">shown honestly — no placeholder numbers</span>}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {planned.map((n) => (
            <Link key={n.key} href={n.href} className="flex items-center justify-between rounded-lg border border-ink-800 px-3 py-2 text-sm hover:border-ink-600">
              <span className="text-fog-300">{n.label}</span><Badge>Phase {n.phase}</Badge>
            </Link>
          ))}
        </div>
      </Card>
    </>
  );
}
