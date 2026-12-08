import { addDays, shortDate } from "@/lib/format";
import type { Project } from "@/lib/types";
import { WsTag } from "@/components/ui";

/** Weekly Gantt-style bars for projects with dates, from 1 week ago to 11 weeks ahead. */
export function Timeline({ projects, today, wsCode }: { projects: Project[]; today: string; wsCode: (id: string) => string }) {
  const start = addDays(today, -7), days = 84;
  const end = addDays(start, days);
  const pct = (iso: string) => Math.max(0, Math.min(100, ((new Date(iso).getTime() - new Date(start).getTime()) / 86_400_000 / days) * 100));
  const dated = projects.filter((p) => p.start_date || p.due_date);
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(start, i * 7));
  if (dated.length === 0) return <p className="rounded-lg border border-dashed border-ink-700 px-4 py-8 text-center text-sm text-fog-400">No projects have start or deadline dates yet.</p>;
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[720px]">
        <div className="relative ml-44 h-6 text-[10px] text-fog-400">
          {weeks.map((w) => <span key={w} className="absolute -translate-x-1/2" style={{ left: `${pct(w)}%` }}>{shortDate(w)}</span>)}
        </div>
        <ul className="space-y-2">
          {dated.map((p) => {
            const s = p.start_date ?? p.due_date!, e = p.due_date ?? p.start_date!;
            const inView = e >= start && s <= end;
            const left = pct(s < start ? start : s), right = pct(e > end ? end : e);
            const late = p.due_date && p.due_date < today && !["completed", "invoiced", "paid"].includes(p.status);
            return (
              <li key={p.id} className="flex items-center gap-2">
                <div className="flex w-44 shrink-0 items-center gap-2 truncate text-sm"><WsTag code={wsCode(p.workspace_id)} /><span className="truncate">{p.name}</span></div>
                <div className="relative h-6 flex-1 rounded bg-ink-850">
                  <span className="absolute inset-y-0 w-px bg-lav-400/60" style={{ left: `${pct(today)}%` }} title="Today" />
                  {inView && <span className={`absolute inset-y-1 rounded ${late ? "bg-bad/60" : "bg-lav-500/70"}`} style={{ left: `${left}%`, width: `${Math.max(right - left, 1.2)}%` }} title={`${shortDate(s)} → ${shortDate(e)}`} />}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
