"use client";

import { Badge } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { diffDefinitions, type Preview, type PreviewOutcome } from "@/lib/workflows/builder";
import type { WorkflowDefinition } from "@/lib/workflows/schema";
import { statusTone } from "../status";

export type VersionView = { id: string; version: number; createdAt: string; definition: WorkflowDefinition | null; stepCount: number };
export type ExecutionView = {
  id: string; status: string; triggerKind: string; createdAt: string; finishedAt: string | null; error: string | null; version: number | null;
  steps: { key: string; action: string; status: string; attempt: number; error: string | null }[];
};

const outcomeText: Record<PreviewOutcome, { label: string; tone: "ok" | "default" | "warn" | "bad" }> = {
  run: { label: "Will run", tone: "ok" }, skip: { label: "Skipped", tone: "default" }, maybe: { label: "Depends on run", tone: "warn" },
  invalid: { label: "Would fail", tone: "bad" }, not_reached: { label: "Not reached", tone: "default" },
};

export function PreviewPanel({ preview, blocked, inputText, setInputText, inputError, onReset }: {
  preview: Preview | null; blocked: string | null; inputText: string; setInputText: (s: string) => void; inputError: string | null; onReset: () => void;
}) {
  return (
    <div className="space-y-3">
      <p className="rounded-md border border-ink-700 px-3 py-2 text-xs text-fog-400">
        A preview only walks through the flow with the input below. It creates nothing and runs nothing. Values that exist only after a real run are shown as unknown, never invented.
      </p>
      <div>
        <div className="mb-1 flex items-center justify-between"><label className="label mb-0" htmlFor="run-input">Run input (JSON object)</label>
          <button type="button" className="text-xs text-lav-300 hover:underline" onClick={onReset}>Use trigger sample</button></div>
        <textarea id="run-input" className="input font-mono text-xs" rows={5} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} aria-invalid={!!inputError} />
        {inputError && <p className="mt-1 text-xs text-bad" role="alert">{inputError}</p>}
      </div>
      {blocked ? <p className="rounded-md border border-bad/40 px-3 py-2 text-sm text-bad" role="status">{blocked}</p> : preview && (
        <>
          <p className="text-sm text-fog-300" role="status">
            {preview.counts.run} will run · {preview.counts.skip} skipped{preview.counts.maybe ? ` · ${preview.counts.maybe} depend on the run` : ""}
            {preview.stopsAt ? ` · stops at “${preview.stopsAt}”` : ""}
          </p>
          <ol className="space-y-2">
            {preview.steps.map((s) => (
              <li key={s.key} className="rounded-lg border border-ink-700 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-fog-400">{s.position + 1}.</span><span className="font-mono text-sm">{s.key}</span>
                  <Badge tone={outcomeText[s.outcome].tone}>{outcomeText[s.outcome].label}</Badge>
                  {s.maxAttempts > 1 && <Badge title="Retries">up to {s.maxAttempts} attempts</Badge>}
                  {s.onFailure === "continue" && <Badge>continues on failure</Badge>}
                </div>
                {s.note && <p className="mt-1 text-xs text-warn">{s.note}</p>}
                {s.problems.map((m, i) => <p key={i} className="mt-1 text-xs text-bad">{m}</p>)}
                {s.params !== null && s.outcome !== "not_reached" && (
                  <pre className="mt-2 max-h-40 overflow-auto rounded-md bg-ink-950 p-2 text-[11px] leading-relaxed text-fog-300">{JSON.stringify(s.params, null, 2)}</pre>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

export function VersionsPanel({ versions, currentId, busy, dirtyNote, onOpen, onMakeCurrent }: {
  versions: VersionView[]; currentId: string | null; busy: boolean; dirtyNote: boolean;
  onOpen: (id: string) => void; onMakeCurrent: (id: string) => void;
}) {
  if (versions.length === 0) return <p className="text-sm text-fog-400">Nothing published yet. Publishing freezes the current draft as version 1.</p>;
  return (
    <ol className="space-y-2">
      {versions.map((v, i) => {
        const prev = versions[i + 1];
        const diff = v.definition ? diffDefinitions(prev?.definition ?? null, v.definition) : [];
        return (
          <li key={v.id} className="rounded-lg border border-ink-700 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Version {v.version}</span>
              {v.id === currentId && <Badge tone="ok">Current</Badge>}
              <span className="text-xs text-fog-400">{dateTime(v.createdAt)} · {v.stepCount} step{v.stepCount === 1 ? "" : "s"}</span>
            </div>
            {v.definition ? (
              <p className="mt-1 text-xs text-fog-400">
                {diff.length === 0 ? "No step changes." : diff.map((d) => `${d.kind} ${d.key}`).join(" · ")}
              </p>
            ) : <p className="mt-1 text-xs text-warn">Uses actions that are no longer available; it can be inspected but not opened.</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn-ghost px-2.5 py-1 text-xs" disabled={busy || !v.definition}
                onClick={() => { if (!dirtyNote || window.confirm("Replace the unsaved editor contents with this version?")) onOpen(v.id); }}>Open as draft</button>
              {v.id !== currentId && (
                <button type="button" className="btn-ghost px-2.5 py-1 text-xs" disabled={busy}
                  onClick={() => { if (window.confirm(`Make version ${v.version} the one that new runs use? Runs already started keep their own version.`)) onMakeCurrent(v.id); }}>
                  Make current
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function HistoryPanel({ executions }: { executions: ExecutionView[] }) {
  if (executions.length === 0) return <p className="text-sm text-fog-400">No runs yet.</p>;
  return (
    <ul className="space-y-2">
      {executions.map((e) => (
        <li key={e.id} className="rounded-lg border border-ink-700 p-3">
          <details>
            <summary className="flex cursor-pointer flex-wrap items-center gap-2">
              <Badge tone={statusTone[e.status] ?? "default"}>{e.status.replace("_", " ")}</Badge>
              <span className="text-sm">{e.triggerKind}{e.version ? ` · v${e.version}` : ""}</span>
              <span className="text-xs text-fog-400">{dateTime(e.createdAt)}</span>
            </summary>
            {e.error && <p className="mt-2 break-words text-xs text-bad">{e.error}</p>}
            <ol className="mt-2 space-y-1">
              {e.steps.length === 0 && <li className="text-xs text-fog-400">No steps recorded.</li>}
              {e.steps.map((s) => (
                <li key={s.key} className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone={statusTone[s.status] ?? "default"}>{s.status.replace("_", " ")}</Badge>
                  <span className="font-mono">{s.key}</span>{s.attempt > 1 && <span className="text-fog-400">attempt {s.attempt}</span>}
                  {s.error && <span className="break-words text-bad">{s.error}</span>}
                </li>
              ))}
            </ol>
          </details>
        </li>
      ))}
    </ul>
  );
}
