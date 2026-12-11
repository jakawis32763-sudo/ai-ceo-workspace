import Link from "next/link";
import { clsx } from "clsx";
import type { ReactNode } from "react";
import type { AttentionItem, MonthPoint, WeekPoint } from "@/lib/dashboard/model";
import { Badge, WsTag } from "./ui";

/** Anchor chips that scroll to a section. Plain links: work without JavaScript and on touch. */
export function SectionNav({ items }: { items: { id: string; label: string; count?: number }[] }) {
  return (
    <nav aria-label="Dashboard sections" className="-mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-2">
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} className="inline-flex items-center gap-1.5 rounded-full border border-ink-700 px-3 py-1.5 text-xs text-fog-300 hover:border-ink-600 hover:text-fog-100">
              {i.label}{typeof i.count === "number" && i.count > 0 && <span className="rounded-full bg-lav-900/60 px-1.5 text-[10px] text-lav-300">{i.count}</span>}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="mt-8 scroll-mt-20">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 id={`${id}-h`} className="text-base font-semibold tracking-tight">{title}</h2>
        {aside && <div className="text-xs text-fog-400">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

const SEV_TONE = { critical: "bad", warn: "warn", info: "default" } as const;
const SEV_BAR = { critical: "bg-bad", warn: "bg-warn", info: "bg-ink-600" } as const;

export function AttentionList({ items, wsCode, limit = 8 }: { items: AttentionItem[]; wsCode: (id: string) => string | undefined; limit?: number }) {
  if (items.length === 0) return <p className="rounded-lg border border-ok/30 bg-ok/5 px-4 py-3 text-sm text-ok">All clear. Nothing needs your attention right now.</p>;
  const shown = items.slice(0, limit);
  return (
    <ul className="divide-y divide-ink-800 rounded-xl border border-ink-700">
      {shown.map((a) => (
        <li key={a.id}>
          <Link href={a.href} className="flex items-start gap-3 px-4 py-3 hover:bg-ink-800/60">
            <span aria-hidden className={clsx("mt-1 h-8 w-1 shrink-0 rounded-full", SEV_BAR[a.severity])} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{a.title}</span>
              <span className="block truncate text-xs text-fog-400">{a.detail}</span>
            </span>
            {a.workspaceId && wsCode(a.workspaceId) && <WsTag code={wsCode(a.workspaceId)!} />}
            <Badge tone={SEV_TONE[a.severity]}>{a.severity}</Badge>
          </Link>
        </li>
      ))}
      {items.length > limit && <li className="px-4 py-2 text-xs text-fog-400">+ {items.length - limit} more</li>}
    </ul>
  );
}

const nf = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Grouped bars (income vs expenses). SVG scales with its container; a text summary below keeps it readable without sight. */
export function MonthlyChart({ data }: { data: MonthPoint[] }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expenses]));
  const W = 360, H = 140, pad = 22, bw = 12, gap = (W - pad * 2) / data.length;
  const y = (v: number) => H - 22 - (v / max) * (H - 38);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Income and expenses for the last six months" className="h-auto w-full">
        {[0, 0.5, 1].map((f) => <line key={f} x1={pad} x2={W - pad} y1={y(max * f)} y2={y(max * f)} className="stroke-ink-700" strokeWidth="0.5" />)}
        <text x={pad} y={y(max) - 3} className="fill-fog-400" fontSize="8">{nf.format(max)}</text>
        {data.map((d, k) => {
          const cx = pad + gap * k + gap / 2;
          return (
            <g key={d.month}>
              <rect x={cx - bw - 1} y={y(d.income)} width={bw} height={Math.max(0, H - 22 - y(d.income))} rx="2" className="fill-ok"><title>{`${d.month} income ${d.income.toLocaleString("en-US")}`}</title></rect>
              <rect x={cx + 1} y={y(d.expenses)} width={bw} height={Math.max(0, H - 22 - y(d.expenses))} rx="2" className="fill-lav-400"><title>{`${d.month} expenses ${d.expenses.toLocaleString("en-US")}`}</title></rect>
              <text x={cx} y={H - 8} textAnchor="middle" className="fill-fog-400" fontSize="9">{MON[Number(d.month.slice(5)) - 1]}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fog-400">
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-ok" />Income</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-lav-400" />Expenses</span>
        <span>Documented gross amounts · management view</span>
      </figcaption>
    </figure>
  );
}

export function WeeklyChart({ data }: { data: WeekPoint[] }) {
  const max = Math.max(1, ...data.map((d) => d.completed));
  const total = data.reduce((s, d) => s + d.completed, 0);
  return (
    <figure>
      <div role="img" aria-label={`Tasks completed per week, ${total} in the last ${data.length} weeks`} className="flex h-28 items-end gap-1.5">
        {data.map((d) => (
          <div key={d.weekStart} className="flex flex-1 flex-col items-center justify-end gap-1" title={`Week of ${d.weekStart}: ${d.completed} completed`}>
            <span className="text-[10px] tabular-nums text-fog-400">{d.completed || ""}</span>
            <div className="w-full rounded-t bg-lav-400/80" style={{ height: `${Math.max(d.completed ? 6 : 2, (d.completed / max) * 80)}px` }} />
            <span className="text-[9px] text-fog-400">{d.weekStart.slice(5)}</span>
          </div>
        ))}
      </div>
      <figcaption className="mt-2 text-xs text-fog-400">{total} tasks completed in {data.length} weeks · bars show the week starting on that date</figcaption>
    </figure>
  );
}

/** Horizontal stacked bar for a set of counts, with legend. Zero segments are skipped. */
export function StatusBar({ parts }: { parts: { label: string; value: number; className: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total === 0) return <p className="text-xs text-fog-400">No activity in this period.</p>;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-ink-800" role="img" aria-label={parts.filter((p) => p.value).map((p) => `${p.label} ${p.value}`).join(", ")}>
        {parts.filter((p) => p.value > 0).map((p) => <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fog-300">
        {parts.filter((p) => p.value > 0).map((p) => <li key={p.label} className="inline-flex items-center gap-1.5"><span className={clsx("size-2 rounded-sm", p.className)} />{p.label} <b className="tabular-nums">{p.value}</b></li>)}
      </ul>
    </div>
  );
}

export function Meter({ pct, tone = "ok", label }: { pct: number; tone?: "ok" | "warn" | "bad"; label: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return <div role="meter" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-ink-800">
    <div className={clsx("h-full", tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : "bg-bad")} style={{ width: `${v}%` }} /></div>;
}
