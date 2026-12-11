"use client";

import { Trash2, ArrowUp, ArrowDown, Plus, X, ArrowLeftRight } from "lucide-react";
import {
  ACTION_CATALOG, OP_LABELS, TRIGGER_CATALOG, TRIGGER_ORDER, findNode, keysBefore, emptyCond,
  type ActionNode, type BranchNode, type BuilderGraph, type CondModel, type Issue,
} from "@/lib/workflows/builder";
import { CONDITION_OPS } from "@/lib/workflows/expr";
import type { TriggerKind } from "@/lib/workflows/types";
import { WEEKDAYS, describeSchedule, type Schedule } from "@/lib/workflows/schedule";

type Props = {
  graph: BuilderGraph; selected: string; issues: Issue[];
  onTrigger: (k: TriggerKind, filter: { key: string; value: string }[], schedule?: Schedule) => void;
  onPatch: (id: string, patch: Partial<ActionNode> | Partial<BranchNode>) => void;
  onRename: (id: string, key: string) => void;
  onMove: (id: string, d: -1 | 1) => void; onFlip: (id: string) => void; onRemove: (id: string) => void;
};

const Msgs = ({ issues }: { issues: Issue[] }) => issues.length === 0 ? null : (
  <ul className="mb-3 space-y-1" role="alert">
    {issues.map((i, n) => <li key={n} className={`rounded-md border px-2 py-1 text-xs ${i.severity === "error" ? "border-bad/40 text-bad" : "border-warn/40 text-warn"}`}>{i.message}</li>)}
  </ul>
);

function CondEditor({ idp, cond, refs, onChange, allowInvert = true }: {
  idp: string; cond: CondModel; refs: string[]; onChange: (c: CondModel) => void; allowInvert?: boolean;
}) {
  const set = (i: number, patch: Partial<CondModel["leaves"][number]>) => onChange({ ...cond, leaves: cond.leaves.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  return (
    <div className="space-y-2">
      <datalist id={`${idp}-refs`}>{refs.map((r) => <option key={r} value={r} />)}</datalist>
      {cond.leaves.map((l, i) => (
        <fieldset key={i} className="rounded-lg border border-ink-700 p-2">
          <legend className="px-1 text-[11px] text-fog-400">Comparison {i + 1}</legend>
          <label className="label" htmlFor={`${idp}-ref-${i}`}>Value to check</label>
          <input id={`${idp}-ref-${i}`} className="input" list={`${idp}-refs`} value={l.ref} onChange={(e) => set(i, { ref: e.target.value })} placeholder="input.priority" />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor={`${idp}-op-${i}`}>Is</label>
              <select id={`${idp}-op-${i}`} className="input" value={l.op} onChange={(e) => set(i, { op: e.target.value as typeof l.op })}>
                {CONDITION_OPS.map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
              </select>
            </div>
            {l.op !== "exists" && l.op !== "not_exists" && (
              <div>
                <label className="label" htmlFor={`${idp}-val-${i}`}>Compared with</label>
                <input id={`${idp}-val-${i}`} className="input" value={l.value} onChange={(e) => set(i, { value: e.target.value })} placeholder={l.op === "in" ? '["a","b"]' : "urgent"} />
              </div>
            )}
          </div>
          {cond.leaves.length > 1 && (
            <button type="button" className="btn-ghost mt-2 px-2 py-1 text-xs" onClick={() => onChange({ ...cond, leaves: cond.leaves.filter((_, j) => j !== i) })}>
              <X className="size-3" />Remove comparison
            </button>
          )}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-ghost px-2.5 py-1 text-xs" disabled={cond.leaves.length >= 10}
          onClick={() => onChange({ ...cond, leaves: [...cond.leaves, { ref: "input.", op: "eq", value: "" }] })}><Plus className="size-3" />Add comparison</button>
        {cond.leaves.length > 1 && (
          <select aria-label="How comparisons combine" className="input w-auto py-1 text-xs" value={cond.mode} onChange={(e) => onChange({ ...cond, mode: e.target.value as "all" | "any" })}>
            <option value="all">All must be true</option><option value="any">Any may be true</option>
          </select>
        )}
        {allowInvert && (
          <label className="flex items-center gap-1.5 text-xs text-fog-300">
            <input type="checkbox" className="size-4 accent-lav-400" checked={cond.negate} onChange={(e) => onChange({ ...cond, negate: e.target.checked })} />Invert
          </label>
        )}
      </div>
    </div>
  );
}

export function Inspector(p: Props) {
  const mine = p.issues.filter((i) => i.nodeId === p.selected);

  if (p.selected === "trigger") {
    const t = p.graph.trigger; const info = TRIGGER_CATALOG[t.kind];
    return (
      <div>
        <Msgs issues={mine} />
        <label className="label" htmlFor="ins-trigger">Starts when</label>
        <select id="ins-trigger" className="input" value={t.kind} onChange={(e) => p.onTrigger(e.target.value as TriggerKind, t.filter, e.target.value === "schedule" ? (t.schedule ?? { cadence: "daily", time: "09:00" }) : undefined)}>
          {TRIGGER_ORDER.map((k) => <option key={k} value={k} disabled={!TRIGGER_CATALOG[k].available && k !== t.kind}>{TRIGGER_CATALOG[k].label}{TRIGGER_CATALOG[k].available ? "" : " (not available yet)"}</option>)}
        </select>
        <p className="mt-1 text-xs text-fog-400">{info.description} {info.note}</p>
        {info.available && !info.wired && (
          <p className="mt-2 rounded-md border border-warn/30 px-2 py-1.5 text-xs text-warn">
            Saved and ready, but the app does not emit this event yet, so it will not start by itself. Use “Run now” until event wiring ships.
          </p>
        )}
        {t.kind === "schedule" && t.schedule && (() => {
          const sc = t.schedule; const set = (n: Schedule) => p.onTrigger(t.kind, t.filter, n);
          return (
            <div className="mt-4 space-y-2">
              <label className="label" htmlFor="ins-cadence">How often</label>
              <select id="ins-cadence" className="input" value={sc.cadence} onChange={(e) => set(e.target.value === "interval" ? { cadence: "interval", everyMinutes: 60 } : e.target.value === "weekly" ? { cadence: "weekly", weekday: 1, time: "09:00" } : { cadence: "daily", time: "09:00" })}>
                <option value="interval">Every few minutes or hours</option><option value="daily">Every day</option><option value="weekly">Every week</option>
              </select>
              {sc.cadence === "interval" && (<><label className="label" htmlFor="ins-every">Every (minutes, 15–1440)</label>
                <input id="ins-every" className="input" type="number" min={15} max={1440} value={sc.everyMinutes} onChange={(e) => set({ cadence: "interval", everyMinutes: Math.min(1440, Math.max(15, Math.round(Number(e.target.value) || 15))) })} /></>)}
              {sc.cadence === "weekly" && (<><label className="label" htmlFor="ins-day">Day</label>
                <select id="ins-day" className="input" value={sc.weekday} onChange={(e) => set({ ...sc, weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></>)}
              {sc.cadence !== "interval" && (<><label className="label" htmlFor="ins-time">Time (Bangkok)</label>
                <input id="ins-time" className="input" type="time" value={sc.time} onChange={(e) => /^\d\d:\d\d$/.test(e.target.value) && set({ ...sc, time: e.target.value })} /></>)}
              <p className="text-xs text-fog-400">Plan: {describeSchedule(sc)}. It actually starts the next time the scheduled worker runs after that moment.</p>
            </div>
          );
        })()}
        {t.kind !== "manual" && t.kind !== "schedule" && info.available && (
          <div className="mt-4">
            <p className="label">Only when (optional)</p>
            {t.filter.map((f, i) => (
              <div key={i} className="mb-2 flex gap-2">
                <input aria-label="Field name" className="input" value={f.key} placeholder="priority" onChange={(e) => p.onTrigger(t.kind, t.filter.map((x, j) => j === i ? { ...x, key: e.target.value } : x), t.schedule)} />
                <input aria-label="Must equal" className="input" value={f.value} placeholder="urgent" onChange={(e) => p.onTrigger(t.kind, t.filter.map((x, j) => j === i ? { ...x, value: e.target.value } : x), t.schedule)} />
                <button type="button" className="btn-ghost px-2" aria-label="Remove filter" onClick={() => p.onTrigger(t.kind, t.filter.filter((_, j) => j !== i), t.schedule)}><X className="size-4" /></button>
              </div>
            ))}
            <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={() => p.onTrigger(t.kind, [...t.filter, { key: "", value: "" }], t.schedule)}><Plus className="size-3" />Add filter</button>
          </div>
        )}
      </div>
    );
  }

  const node = findNode(p.graph, p.selected);
  if (!node) return <p className="text-sm text-fog-400">Select a step to edit it.</p>;
  const prior = keysBefore(p.graph, p.selected);
  const refs = ["input.", ...prior.flatMap((n) => (ACTION_CATALOG[n.action]?.outputs ?? []).map((o) => `steps.${n.key}.${o}`))];

  const common = (
    <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-800 pt-3">
      <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => p.onMove(node.id, -1)}><ArrowUp className="size-3.5" />Up</button>
      <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => p.onMove(node.id, 1)}><ArrowDown className="size-3.5" />Down</button>
      {node.type === "action" && p.graph.nodes.some((n) => n.type === "branch" && [...n.then, ...n.else].some((x) => x.id === node.id)) && (
        <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => p.onFlip(node.id)}><ArrowLeftRight className="size-3.5" />Other lane</button>
      )}
      <button type="button" className="btn-danger ml-auto px-2.5 py-1.5 text-xs" onClick={() => p.onRemove(node.id)}><Trash2 className="size-3.5" />Delete</button>
    </div>
  );

  if (node.type === "branch") {
    return (
      <div>
        <Msgs issues={mine} />
        <label className="label" htmlFor="ins-label">Name</label>
        <input id="ins-label" className="input mb-3" value={node.label} maxLength={80} onChange={(e) => p.onPatch(node.id, { label: e.target.value })} />
        <p className="label">Branch when</p>
        <CondEditor idp="br" cond={node.cond} refs={refs} onChange={(cond) => p.onPatch(node.id, { cond })} />
        <p className="mt-2 text-xs text-fog-400">Steps in “If true” run when this holds; steps in “Otherwise” run when it does not.</p>
        {common}
      </div>
    );
  }

  const info = ACTION_CATALOG[node.action];
  const inBranch = p.graph.nodes.some((n) => n.type === "branch" && [...n.then, ...n.else].some((x) => x.id === node.id));
  const setParam = (name: string, v: string) => p.onPatch(node.id, { params: { ...node.params, [name]: v } });
  return (
    <div>
      <Msgs issues={mine} />
      <p className="text-sm font-medium">{info?.label ?? node.action}</p>
      <p className="mb-3 text-xs text-fog-400">{info?.description}</p>
      <label className="label" htmlFor="ins-key">Step name (used in references)</label>
      <input id="ins-key" className="input mb-3 font-mono text-xs" value={node.key} maxLength={40} onChange={(e) => p.onRename(node.id, e.target.value)} spellCheck={false} />
      {info?.fields.map((f) => (
        <div key={f.name} className="mb-3">
          <label className="label" htmlFor={`ins-${f.name}`}>{f.label}{f.required && <span className="text-lav-400"> *</span>}</label>
          {f.kind === "select" ? (
            <select id={`ins-${f.name}`} className="input" value={node.params[f.name] ?? ""} onChange={(e) => setParam(f.name, e.target.value)}>
              {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : f.kind === "textarea" ? (
            <textarea id={`ins-${f.name}`} className="input" rows={3} maxLength={f.max} value={node.params[f.name] ?? ""} onChange={(e) => setParam(f.name, e.target.value)} />
          ) : (
            <input id={`ins-${f.name}`} className="input" type={f.kind === "date" ? "text" : "text"} maxLength={f.max} value={node.params[f.name] ?? ""} onChange={(e) => setParam(f.name, e.target.value)} placeholder={f.kind === "date" ? "2026-12-31" : undefined} />
          )}
          {f.kind !== "select" && (
            <select aria-label={`Insert a value into ${f.label}`} className="input mt-1 py-1 text-xs" value="" onChange={(e) => { if (e.target.value) setParam(f.name, `${node.params[f.name] ?? ""}{{${e.target.value}}}`); }}>
              <option value="">Insert a value…</option>
              <option value="input.field">From the run input: {"{{input.field}}"} (edit the name)</option>
              {prior.flatMap((n) => (ACTION_CATALOG[n.action]?.outputs ?? []).map((o) => <option key={`${n.key}.${o}`} value={`steps.${n.key}.${o}`}>From step {n.key}: {o}</option>))}
            </select>
          )}
          {f.hint && <p className="mt-1 text-xs text-fog-400">{f.hint}</p>}
        </div>
      ))}

      {!inBranch && (
        <div className="mb-3 rounded-lg border border-ink-700 p-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-lav-400" checked={!!node.when}
            onChange={(e) => p.onPatch(node.id, { when: e.target.checked ? emptyCond() : undefined })} />Run this step only if…</label>
          {node.when && <div className="mt-2"><CondEditor idp="when" cond={node.when} refs={refs} onChange={(when) => p.onPatch(node.id, { when })} /></div>}
        </div>
      )}

      <details className="rounded-lg border border-ink-700 p-2">
        <summary className="cursor-pointer text-sm text-fog-300">Failure handling and retries</summary>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="col-span-2">
            <label className="label" htmlFor="ins-onfail">If this step fails</label>
            <select id="ins-onfail" className="input" value={node.onFailure} onChange={(e) => p.onPatch(node.id, { onFailure: e.target.value as "fail" | "continue" })}>
              <option value="fail">Stop the workflow</option><option value="continue">Continue with the next step</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="ins-attempts">Attempts (1–10)</label>
            <input id="ins-attempts" className="input" type="number" min={1} max={10} value={node.maxAttempts} onChange={(e) => p.onPatch(node.id, { maxAttempts: clamp(+e.target.value, 1, 10) })} />
          </div>
          <div>
            <label className="label" htmlFor="ins-backoff">Wait between</label>
            <select id="ins-backoff" className="input" value={node.backoff} onChange={(e) => p.onPatch(node.id, { backoff: e.target.value as "fixed" | "exponential" })}>
              <option value="exponential">Growing delay</option><option value="fixed">Same delay</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="ins-base">First delay (seconds)</label>
            <input id="ins-base" className="input" type="number" min={0.1} step={0.5} value={node.baseDelayMs / 1000} onChange={(e) => p.onPatch(node.id, { baseDelayMs: clamp(Math.round(+e.target.value * 1000), 100, 3_600_000) })} />
          </div>
          <div>
            <label className="label" htmlFor="ins-timeout">Time limit (seconds)</label>
            <input id="ins-timeout" className="input" type="number" min={0.1} max={300} step={1} value={node.timeoutMs / 1000} onChange={(e) => p.onPatch(node.id, { timeoutMs: clamp(Math.round(+e.target.value * 1000), 100, 300_000) })} />
          </div>
        </div>
      </details>
      {common}
    </div>
  );
}

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);
