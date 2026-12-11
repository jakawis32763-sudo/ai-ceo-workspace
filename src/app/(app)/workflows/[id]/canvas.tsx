"use client";

import { clsx } from "clsx";
import { AlertTriangle, GitBranch, Play, Plus, Zap } from "lucide-react";
import { ACTION_CATALOG, OP_LABELS, TRIGGER_CATALOG, type ActionNode, type BranchNode, type BuilderGraph, type CondModel, type Issue } from "@/lib/workflows/builder";
import type { Where } from "@/lib/workflows/builder";

export type InsertKind = { type: "action"; action: string } | { type: "branch" };
type Props = {
  graph: BuilderGraph; selected: string | null; issues: Issue[];
  onSelect: (id: string) => void; onInsert: (where: Where, index: number, kind: InsertKind) => void;
};

export function describeCond(c: CondModel): string {
  const parts = c.leaves.map((l) => `${l.ref || "…"} ${OP_LABELS[l.op] ?? l.op}${l.op === "exists" || l.op === "not_exists" ? "" : ` ${l.value || "…"}`}`);
  const text = parts.join(c.mode === "all" ? " and " : " or ");
  return c.negate ? `not (${text})` : text;
}

const Line = () => <div aria-hidden className="mx-auto h-4 w-px bg-ink-600" />;

function AddMenu({ label, onPick, allowBranch }: { label: string; onPick: (k: InsertKind) => void; allowBranch: boolean }) {
  const pick = (e: React.MouseEvent<HTMLButtonElement>, k: InsertKind) => {
    onPick(k);
    e.currentTarget.closest("details")?.removeAttribute("open");
  };
  return (
    <details className="group relative mx-auto w-fit">
      <summary aria-label={label} title={label}
        className="flex size-7 cursor-pointer list-none items-center justify-center rounded-full border border-ink-600 bg-ink-850 text-fog-300 transition hover:border-lav-500 hover:text-lav-300 focus-visible:outline-2 focus-visible:outline-lav-400 [&::-webkit-details-marker]:hidden">
        <Plus className="size-4" />
      </summary>
      <div role="menu" className="absolute left-1/2 z-20 mt-1 w-60 -translate-x-1/2 rounded-lg border border-ink-600 bg-ink-850 p-1 shadow-xl">
        {Object.entries(ACTION_CATALOG).map(([k, a]) => (
          <button key={k} role="menuitem" type="button" onClick={(e) => pick(e, { type: "action", action: k })}
            className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-ink-800 focus-visible:bg-ink-800 focus-visible:outline-none">
            <span className="font-medium">{a.label}</span>
            <span className="block text-xs text-fog-400">{a.sideEffect ? "Changes data" : "No side effects"}</span>
          </button>
        ))}
        {allowBranch && (
          <button role="menuitem" type="button" onClick={(e) => pick(e, { type: "branch" })}
            className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-ink-800 focus-visible:bg-ink-800 focus-visible:outline-none">
            <span className="flex items-center gap-1.5 font-medium"><GitBranch className="size-3.5" />Condition branch</span>
            <span className="block text-xs text-fog-400">Different steps when a condition is true or false</span>
          </button>
        )}
      </div>
    </details>
  );
}

function NodeShell({ id, selected, onSelect, issues, icon, title, subtitle, tone = "default" }: {
  id: string; selected: boolean; onSelect: (id: string) => void; issues: Issue[]; icon: React.ReactNode; title: string; subtitle?: string; tone?: "default" | "trigger";
}) {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warns = issues.length - errors;
  return (
    <button type="button" onClick={() => onSelect(id)} aria-pressed={selected}
      className={clsx("flex w-full items-start gap-3 rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-lav-400",
        selected ? "border-lav-400 bg-lav-900/40" : tone === "trigger" ? "border-lav-500/40 bg-ink-900 hover:border-lav-400" : "border-ink-700 bg-ink-900 hover:border-ink-600",
        errors > 0 && !selected && "border-bad/50")}>
      <span className={clsx("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg", tone === "trigger" ? "bg-lav-900 text-lav-300" : "bg-ink-800 text-fog-300")}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        {subtitle && <span className="mt-0.5 block truncate text-xs text-fog-400">{subtitle}</span>}
      </span>
      {issues.length > 0 && (
        <span className={clsx("flex shrink-0 items-center gap-1 text-xs", errors ? "text-bad" : "text-warn")} title={issues.map((i) => i.message).join("\n")}>
          <AlertTriangle className="size-3.5" aria-hidden /><span className="sr-only">{errors} errors, {warns} warnings</span>{issues.length}
        </span>
      )}
    </button>
  );
}

function ActionCard({ n, p, nodeIssues }: { n: ActionNode; p: Props; nodeIssues: Issue[] }) {
  const info = ACTION_CATALOG[n.action];
  const first = Object.values(n.params).find((v) => v.trim() !== "");
  return (
    <NodeShell id={n.id} selected={p.selected === n.id} onSelect={p.onSelect} issues={nodeIssues}
      icon={<Play className="size-4" />} title={info?.label ?? n.action}
      subtitle={`${n.key}${n.when ? " · only if…" : ""}${first ? ` · ${first}` : ""}`} />
  );
}

function BranchCard({ b, p }: { b: BranchNode; p: Props }) {
  const own = p.issues.filter((i) => i.nodeId === b.id);
  const lane = (name: "then" | "else", list: ActionNode[]) => (
    <div className="min-w-0 rounded-lg border border-ink-700/70 bg-ink-950/40 p-2">
      <p className={clsx("mb-2 text-center text-[11px] font-semibold uppercase tracking-wider", name === "then" ? "text-ok" : "text-warn")}>{name === "then" ? "If true" : "Otherwise"}</p>
      {list.map((n) => (
        <div key={n.id}>
          <ActionCard n={n} p={p} nodeIssues={p.issues.filter((i) => i.nodeId === n.id)} />
          <Line />
        </div>
      ))}
      <AddMenu label={`Add a step to the “${name === "then" ? "if true" : "otherwise"}” lane`} allowBranch={false}
        onPick={(k) => p.onInsert({ container: b.id, lane: name }, list.length, k)} />
    </div>
  );
  return (
    <div className={clsx("rounded-xl border p-2", p.selected === b.id ? "border-lav-400" : "border-ink-700")}>
      <NodeShell id={b.id} selected={p.selected === b.id} onSelect={p.onSelect} issues={own} icon={<GitBranch className="size-4" />}
        title={b.label || "Condition branch"} subtitle={describeCond(b.cond)} />
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{lane("then", b.then)}{lane("else", b.else)}</div>
    </div>
  );
}

export function Canvas(p: Props) {
  const t = p.graph.trigger;
  const tIssues = p.issues.filter((i) => i.nodeId === "trigger");
  return (
    <div className="mx-auto max-w-2xl" role="group" aria-label="Workflow steps, top to bottom">
      <NodeShell id="trigger" selected={p.selected === "trigger"} onSelect={p.onSelect} issues={tIssues} tone="trigger"
        icon={<Zap className="size-4" />} title={`Trigger: ${TRIGGER_CATALOG[t.kind].label}`}
        subtitle={t.filter.length ? t.filter.map((f) => `${f.key}=${f.value}`).join(", ") : TRIGGER_CATALOG[t.kind].description} />
      <Line />
      {p.graph.nodes.map((n, i) => (
        <div key={n.id}>
          <AddMenu label={`Add a step before step ${i + 1}`} allowBranch onPick={(k) => p.onInsert({ container: "root" }, i, k)} />
          <Line />
          {n.type === "action" ? <ActionCard n={n} p={p} nodeIssues={p.issues.filter((x) => x.nodeId === n.id)} /> : <BranchCard b={n} p={p} />}
          <Line />
        </div>
      ))}
      <AddMenu label="Add a step at the end" allowBranch onPick={(k) => p.onInsert({ container: "root" }, p.graph.nodes.length, k)} />
      {p.graph.nodes.length === 0 && <p className="mt-3 text-center text-xs text-fog-400">Press + to add the first step.</p>}
    </div>
  );
}
