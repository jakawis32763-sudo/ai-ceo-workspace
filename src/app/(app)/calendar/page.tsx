import Link from "next/link";
import { clsx } from "clsx";
import { getAppContext, hideDemo } from "@/lib/context";
import { buildCalendarItems, monthGrid, weekOf, type CalItem } from "@/lib/calendar";
import { addDays, shortDate, todayISO } from "@/lib/format";
import { eventKindLabel, priorityLabel } from "@/lib/labels";
import { planDay } from "@/lib/planner";
import type { Brand, CalendarEvent, LedgerEntry, Project, Task } from "@/lib/types";
import { Badge, Card, DemoTag, Empty, ErrorNote, PageHeader, WsTag } from "@/components/ui";
import { SubmitButton } from "@/components/forms";
import { EventForm } from "./event-form";
import { deleteEvent } from "./actions";

export const metadata = { title: "Calendar" };

const dot: Record<CalItem["kind"], string> = { event: "bg-lav-400", task: "bg-fog-300", deadline: "bg-warn", payment: "bg-ok" };
const kindName: Record<CalItem["kind"], string> = { event: "Event", task: "Task due", deadline: "Project deadline", payment: "Payment due" };
const reasonLabel = { overdue: "Overdue", due_today: "Due today", due_soon: "Due soon", in_progress: "In progress" } as const;
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; d?: string; h?: string }> }) {
  const sp = await searchParams;
  const today = todayISO();
  const view = sp.view === "week" || sp.view === "day" ? sp.view : "month";
  const d = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : today;
  const hours = Math.min(12, Math.max(1, Number(sp.h) || 6));

  const grid = monthGrid(d);
  const range = view === "month" ? { from: grid[0][0], to: grid[grid.length - 1][6] } : view === "week" ? { from: weekOf(d)[0], to: weekOf(d)[6] } : { from: d, to: d };

  const { supabase, scopeIds, workspaces, scopedWorkspace, wsById, demoMode } = await getAppContext();
  const nd = <Q,>(q: Q) => hideDemo(q, demoMode);
  const [er, tr, pr, lr, br] = await Promise.all([
    nd(supabase.from("events").select("*").in("workspace_id", scopeIds).lte("starts_at", `${range.to}T23:59:59+07:00`)),
    nd(supabase.from("tasks").select("*").in("workspace_id", scopeIds).not("status", "in", "(completed,invoiced,paid,cancelled)").limit(500)),
    nd(supabase.from("projects").select("*").in("workspace_id", scopeIds).not("status", "in", "(completed,invoiced,paid,cancelled)")),
    nd(supabase.from("ledger_entries").select("*").in("workspace_id", scopeIds).eq("status", "expected").gte("due_date", range.from).lte("due_date", range.to)),
    nd(supabase.from("brands").select("*").in("workspace_id", scopeIds).eq("status", "active")),
  ]);
  const err = [er, tr, pr, lr, br].find((r) => r.error)?.error;
  const tasks = (tr.data ?? []) as Task[];
  const items = buildCalendarItems({
    events: (er.data ?? []) as CalendarEvent[], tasks, projects: (pr.data ?? []) as Project[], ledger: (lr.data ?? []) as LedgerEntry[], ...range,
  });
  const byDate = new Map<string, CalItem[]>();
  for (const i of items) byDate.set(i.date, [...(byDate.get(i.date) ?? []), i]);
  const code = (id: string) => wsById.get(id)?.code ?? "?";

  const shift = (dir: 1 | -1) => {
    if (view !== "month") return addDays(d, dir * (view === "week" ? 7 : 1));
    const [y, m] = d.split("-").map(Number);
    const t = y * 12 + (m - 1) + dir;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
  };
  const link = (v: string, date: string) => `/calendar?view=${v}&d=${date}`;
  const monthLabel = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(d.slice(0, 7) + "-01T00:00:00Z"));
  const dayLabel = new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));
  const title = view === "month" ? monthLabel : view === "week" ? `${shortDate(range.from)} – ${shortDate(range.to)}` : dayLabel;
  const plan = view === "day" ? planDay(tasks, d, { capacityMinutes: hours * 60 }) : null;

  const row = (i: CalItem, withDelete = false) => (
    <li key={i.key} className="flex items-center gap-2 py-2 text-sm">
      <span className={clsx("size-2 shrink-0 rounded-full", dot[i.kind])} />
      <span className="w-12 shrink-0 text-xs text-fog-400">{i.time ?? "all day"}</span>
      <WsTag code={code(i.workspace_id)} />
      <Link href={i.href} className="min-w-0 flex-1 truncate hover:underline">{i.title}</Link>
      {i.is_demo && <DemoTag />}
      <span className="hidden text-[11px] text-fog-400 sm:inline">{i.kind === "event" && i.eventKind ? eventKindLabel[i.eventKind as keyof typeof eventKindLabel] : kindName[i.kind]}</span>
      {withDelete && i.refId && (
        <form action={deleteEvent}><input type="hidden" name="id" value={i.refId} />
          <SubmitButton variant="ghost" confirm="Delete this event (all repeats)?">✕</SubmitButton></form>
      )}
    </li>
  );

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle={<>{scopedWorkspace ? `${scopedWorkspace.code} · ${scopedWorkspace.name}` : "All businesses"} · events, task due dates, project deadlines and payment dates in one place</>}
        actions={<>{(["month", "week", "day"] as const).map((v) => <Link key={v} href={link(v, d)} className={v === view ? "btn-primary" : "btn-ghost"}>{v[0].toUpperCase() + v.slice(1)}</Link>)}</>}
      />
      {err && <div className="mb-4"><ErrorNote>{err.message}</ErrorNote></div>}
      <div className="mb-3 flex items-center gap-2">
        <Link href={link(view, shift(-1))} className="btn-ghost" aria-label="Previous">←</Link>
        <Link href={link(view, today)} className="btn-ghost">Today</Link>
        <Link href={link(view, shift(1))} className="btn-ghost" aria-label="Next">→</Link>
        <h2 className="ml-2 text-base font-medium">{title}</h2>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {view === "month" && (
            <Card className="p-2 sm:p-3">
              <div className="grid grid-cols-7 gap-px text-center text-[11px] text-fog-400">{weekdays.map((w) => <div key={w} className="py-1">{w}</div>)}</div>
              <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg bg-ink-800">
                {grid.flat().map((date) => {
                  const list = byDate.get(date) ?? [];
                  const inMonth = date.slice(0, 7) === d.slice(0, 7);
                  return (
                    <Link key={date} href={link("day", date)} aria-label={`${date}: ${list.length} items`}
                      className={clsx("min-h-16 bg-ink-900 p-1 hover:bg-ink-850 sm:min-h-24 sm:p-1.5", !inMonth && "opacity-40")}>
                      <span className={clsx("inline-flex size-5 items-center justify-center rounded-full text-[11px]", date === today ? "bg-lav-400 font-semibold text-ink-950" : "text-fog-300")}>{Number(date.slice(8))}</span>
                      <div className="mt-0.5 hidden space-y-0.5 sm:block">
                        {list.slice(0, 3).map((i) => (
                          <p key={i.key} className="flex items-center gap-1 truncate text-[11px] text-fog-300"><span className={clsx("size-1.5 shrink-0 rounded-full", dot[i.kind])} />{i.time && <span className="text-fog-400">{i.time}</span>}<span className="truncate">{i.title}</span></p>
                        ))}
                        {list.length > 3 && <p className="text-[10px] text-fog-400">+{list.length - 3} more</p>}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-0.5 sm:hidden">{list.slice(0, 6).map((i) => <span key={i.key} className={clsx("size-1.5 rounded-full", dot[i.kind])} />)}</div>
                    </Link>
                  );
                })}
              </div>
              <p className="mt-2 flex flex-wrap gap-3 px-1 text-[11px] text-fog-400">
                {(Object.keys(dot) as CalItem["kind"][]).map((k) => <span key={k} className="flex items-center gap-1"><span className={clsx("size-1.5 rounded-full", dot[k])} />{kindName[k]}</span>)}
              </p>
            </Card>
          )}

          {view === "week" && (
            <div className="space-y-3">
              {weekOf(d).map((date) => (
                <Card key={date} title={<Link href={link("day", date)} className={date === today ? "text-lav-300" : ""}>{new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"))}{date === today && " · today"}</Link>}>
                  {(byDate.get(date) ?? []).length === 0 ? <p className="text-sm text-fog-400">Nothing scheduled.</p> : <ul className="divide-y divide-ink-800">{(byDate.get(date) ?? []).map((i) => row(i))}</ul>}
                </Card>
              ))}
            </div>
          )}

          {view === "day" && (
            <>
              <Card title={`Schedule (${(byDate.get(d) ?? []).length})`}>
                {(byDate.get(d) ?? []).length === 0 ? <Empty>Nothing scheduled for this day.</Empty> : <ul className="divide-y divide-ink-800">{(byDate.get(d) ?? []).map((i) => row(i, true))}</ul>}
              </Card>
              {plan && (
                <Card title="Suggested focus plan" action={<span className="text-[11px] text-fog-400">rule-based suggestion · changes nothing</span>}>
                  <form className="mb-3 flex items-center gap-2 text-sm text-fog-300">
                    <input type="hidden" name="view" value="day" /><input type="hidden" name="d" value={d} />
                    <label htmlFor="h">Working hours</label>
                    <input id="h" name="h" type="number" min={1} max={12} defaultValue={hours} className="input w-20 py-1" />
                    <button className="btn-ghost py-1">Recalculate</button>
                  </form>
                  {plan.scheduled.length === 0 ? <Empty>No urgent tasks. Enjoy a lighter day or pull something forward from Projects.</Empty> : (
                    <>
                      <p className="mb-2 text-xs text-fog-400">{Math.round((plan.usedMinutes / 60) * 10) / 10} h of {hours} h planned · {plan.scheduled.length} task{plan.scheduled.length === 1 ? "" : "s"}</p>
                      <ol className="space-y-1.5">
                        {plan.scheduled.map((p, n) => (
                          <li key={p.task.id} className="flex items-center gap-2 rounded-lg border border-ink-800 px-3 py-2 text-sm">
                            <span className="w-5 text-xs text-fog-400">{n + 1}</span><WsTag code={code(p.task.workspace_id)} />
                            <span className="min-w-0 flex-1 truncate">{p.task.title}</span>
                            <Badge tone={p.reason === "overdue" ? "bad" : p.reason === "due_today" ? "warn" : "default"}>{reasonLabel[p.reason]}</Badge>
                            <span className="w-14 text-right text-xs tabular-nums text-fog-400">{p.minutes} min</span>
                          </li>
                        ))}
                      </ol>
                      {plan.deferred.length > 0 && (
                        <details className="mt-3 text-sm text-fog-400"><summary className="cursor-pointer">{plan.deferred.length} task{plan.deferred.length === 1 ? "" : "s"} do not fit today</summary>
                          <ul className="mt-2 space-y-1">{plan.deferred.map((p) => <li key={p.task.id} className="flex justify-between gap-2"><span className="truncate">{p.task.title} · {priorityLabel[p.task.priority]}</span><span>{p.minutes} min</span></li>)}</ul>
                        </details>
                      )}
                    </>
                  )}
                </Card>
              )}
            </>
          )}
        </div>

        <Card title="New event">
          <EventForm workspaces={workspaces} brands={(br.data ?? []) as Brand[]} defaultWs={scopedWorkspace?.id ?? workspaces[0]?.id} defaultDate={view === "day" ? d : today} />
          <p className="mt-3 text-xs text-fog-400">Times are Thailand time. Existing events are never moved automatically — schedule suggestions only appear for you to decide. Payment dates come from the Finance ledger. Google Calendar sync is not connected yet.</p>
        </Card>
      </div>
    </>
  );
}
