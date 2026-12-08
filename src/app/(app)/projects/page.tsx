import { getAppContext, hideDemo } from "@/lib/context";
import { shortDate, todayISO } from "@/lib/format";
import { OPEN_STATUSES, priorityLabel } from "@/lib/labels";
import type { Brand, Client, Project, Task } from "@/lib/types";
import { Badge, Card, DemoTag, Empty, ErrorNote, PageHeader, WsTag } from "@/components/ui";
import { ProjectForm, TaskForm } from "./forms";
import { Board, type BoardCard } from "./board";
import { Timeline } from "./timeline";
import { StatusSelect } from "./status-select";

export const metadata = { title: "Projects & WIP" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ show?: string; view?: string }> }) {
  const { show, view: viewParam } = await searchParams;
  const view = viewParam === "board" || viewParam === "timeline" ? viewParam : "list";
  const showAll = show === "all";
  const { supabase, scopeIds, workspaces, scopedWorkspace, wsById, demoMode } = await getAppContext();
  const today = todayISO();
  const nd = <Q,>(q: Q) => hideDemo(q, demoMode);

  let pq = nd(supabase.from("projects").select("*").in("workspace_id", scopeIds));
  let tq = nd(supabase.from("tasks").select("*").in("workspace_id", scopeIds));
  if (!showAll) { pq = pq.in("status", OPEN_STATUSES); tq = tq.in("status", OPEN_STATUSES); }
  const [pr, tr, cr, br] = await Promise.all([
    pq.order("due_date", { ascending: true, nullsFirst: false }),
    tq.order("due_date", { ascending: true, nullsFirst: false }).limit(300),
    nd(supabase.from("clients").select("*").in("workspace_id", scopeIds).eq("status", "active")).order("name"),
    nd(supabase.from("brands").select("*").in("workspace_id", scopeIds)).order("name"),
  ]);
  const err = [pr, tr, cr, br].find((r) => r.error)?.error;
  const projects = (pr.data ?? []) as Project[];
  const tasks = (tr.data ?? []) as Task[];
  const projName = new Map(projects.map((p) => [p.id, p.name]));
  const defaultWs = scopedWorkspace?.id ?? workspaces[0]?.id;
  const code = (id: string) => wsById.get(id)?.code ?? "?";
  const taskCards: BoardCard[] = tasks.map((t) => ({
    id: t.id, title: t.title, subtitle: t.project_id ? projName.get(t.project_id) ?? "Project" : "No project", status: t.status, priority: t.priority,
    due: t.due_date ? shortDate(t.due_date) : null, late: !!t.due_date && t.due_date < today && OPEN_STATUSES.includes(t.status), ws: code(t.workspace_id), demo: t.is_demo, progress: t.progress,
  }));
  const projectCards: BoardCard[] = projects.map((p) => ({
    id: p.id, title: p.name, subtitle: priorityLabel[p.priority], status: p.status, priority: p.priority,
    due: p.due_date ? shortDate(p.due_date) : null, late: !!p.due_date && p.due_date < today && OPEN_STATUSES.includes(p.status), ws: code(p.workspace_id), demo: p.is_demo, progress: null,
  }));

  return (
    <>
      <PageHeader
        title="Projects & WIP"
        subtitle="Work in progress across all your businesses."
        actions={<>
          {(["list", "board", "timeline"] as const).map((v) => (
            <a key={v} href={`/projects?view=${v}${showAll ? "&show=all" : ""}`} className={v === view ? "btn-primary" : "btn-ghost"}>{v === "board" ? "Kanban" : v === "list" ? "List" : "Timeline"}</a>
          ))}
          <a href={`/projects?view=${view}${showAll ? "" : "&show=all"}`} className="btn-ghost">{showAll ? "Open only" : "Show completed"}</a>
        </>}
      />
      {err && <div className="mb-4"><ErrorNote>{err.message}</ErrorNote></div>}
      {view === "board" && (
        <div className="mb-4 space-y-4">
          <Card title={`Tasks board (${tasks.length})`}><Board table="tasks" cards={taskCards} /></Card>
          <Card title={`Projects board (${projects.length})`}><Board table="projects" cards={projectCards} /></Card>
        </div>
      )}
      {view === "timeline" && (
        <Card className="mb-4" title="Project timeline"><Timeline projects={projects} today={today} wsCode={code} /></Card>
      )}
      <div className={`grid gap-4 ${view === "list" ? "xl:grid-cols-[minmax(0,1fr)_380px]" : "lg:grid-cols-2"}`}>
        <div className={`min-w-0 space-y-4 ${view === "list" ? "" : "hidden"}`}>
          <Card title={`Tasks (${tasks.length})`}>
            {tasks.length === 0 ? <Empty>No {showAll ? "" : "open "}tasks.</Empty> : (
              <ul className="divide-y divide-ink-800">
                {tasks.map((t) => {
                  const late = t.due_date && t.due_date < today && OPEN_STATUSES.includes(t.status);
                  return (
                    <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                      <WsTag code={wsById.get(t.workspace_id)?.code ?? "?"} />
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="truncate text-sm">{t.title} {t.is_demo && <DemoTag />}</p>
                        <p className="truncate text-xs text-fog-400">{t.project_id ? projName.get(t.project_id) ?? "Project" : "No project"} · {priorityLabel[t.priority]}</p>
                      </div>
                      <span className={`text-xs ${late ? "text-bad" : "text-fog-400"}`}>{late ? "Overdue · " : ""}{shortDate(t.due_date)}</span>
                      <StatusSelect id={t.id} table="tasks" value={t.status} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card title={`Projects (${projects.length})`}>
            {projects.length === 0 ? <Empty>No {showAll ? "" : "open "}projects.</Empty> : (
              <ul className="divide-y divide-ink-800">
                {projects.map((p) => {
                  const ptasks = tasks.filter((t) => t.project_id === p.id);
                  const pct = ptasks.length ? Math.round(ptasks.reduce((s, t) => s + t.progress, 0) / ptasks.length) : null;
                  const late = p.due_date && p.due_date < today && OPEN_STATUSES.includes(p.status);
                  return (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                      <WsTag code={wsById.get(p.workspace_id)?.code ?? "?"} />
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="truncate text-sm font-medium">{p.name} {p.is_demo && <DemoTag />} {p.is_recurring && <Badge tone="lav">Monthly</Badge>}</p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-ink-700"><div className="h-full bg-lav-400" style={{ width: `${pct ?? 0}%` }} /></div>
                          <span className="text-[11px] text-fog-400">{pct === null ? "no tasks" : `${pct}% · ${ptasks.length} open tasks`}</span>
                        </div>
                      </div>
                      <span className={`text-xs ${late ? "text-bad" : "text-fog-400"}`}>{late ? "Past due · " : ""}{shortDate(p.due_date)}</span>
                      <StatusSelect id={p.id} table="projects" value={p.status} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="New task"><div id="new-task" className="scroll-mt-20"><TaskForm workspaces={workspaces} projects={projects} defaultWs={defaultWs} /></div></Card>
          <Card title="New project"><ProjectForm workspaces={workspaces} clients={(cr.data ?? []) as Client[]} brands={(br.data ?? []) as Brand[]} defaultWs={defaultWs} /></Card>
        </div>
      </div>
    </>
  );
}
