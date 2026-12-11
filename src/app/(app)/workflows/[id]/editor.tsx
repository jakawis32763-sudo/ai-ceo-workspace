"use client";

import { useCallback, useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { clsx } from "clsx";
import { CheckCircle2, Play, Rocket, Save } from "lucide-react";
import { Badge, Card } from "@/components/ui";
import {
  TRIGGER_CATALOG, canonical, insertNode, moveNode, flipLane, newAction, newBranch, previewDefinition, removeNode,
  renameKey, setTrigger, updateNode, validateGraph, type ActionNode, type BranchNode, type BuilderGraph, type Where,
} from "@/lib/workflows/builder";
import type { TriggerKind, JsonObject } from "@/lib/workflows/types";
import { makeVersionCurrent, publishWorkflow, restoreVersionToDraft, runWorkflowNow, saveDraft, setWorkflowStatus, archiveWorkflow } from "../actions";
import { statusTone } from "../status";
import { Canvas, type InsertKind } from "./canvas";
import { Inspector } from "./inspector";
import { HistoryPanel, PreviewPanel, VersionsPanel, type ExecutionView, type VersionView } from "./panels";

export type { ExecutionView, VersionView };
type Tab = "preview" | "versions" | "history";

const sampleFor = (k: TriggerKind) => JSON.stringify(TRIGGER_CATALOG[k].sample, null, 2);

export function WorkflowEditor({ workflow, initialGraph, initialRevision, versions, executions, wsTag }: {
  workflow: { id: string; name: string; status: string; currentVersionId: string | null; workspaceCode: string; workspaceName: string };
  initialGraph: BuilderGraph; initialRevision: number; versions: VersionView[]; executions: ExecutionView[]; wsTag: ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [graph, setGraph] = useState(initialGraph);
  const [revision, setRevision] = useState(initialRevision);
  const [savedCanon, setSavedCanon] = useState(() => canonical(initialGraph));
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("preview");
  const [inputText, setInputText] = useState(() => sampleFor(initialGraph.trigger.kind));
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmRun, setConfirmRun] = useState(false);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());

  const dirty = canonical(graph) !== savedCanon;
  const validation = useMemo(() => validateGraph(graph), [graph]);
  const errors = validation.issues.filter((i) => i.severity === "error");

  const { input, inputError } = useMemo(() => {
    try {
      const v = inputText.trim() === "" ? {} : JSON.parse(inputText);
      if (v === null || typeof v !== "object" || Array.isArray(v)) return { input: null, inputError: "Input must be a JSON object, e.g. {\"who\":\"Fairy\"}." };
      return { input: v as JsonObject, inputError: null };
    } catch { return { input: null, inputError: "Input is not valid JSON." }; }
  }, [inputText]);

  const preview = useMemo(() => (validation.definition && input ? previewDefinition(validation.definition, input) : null), [validation.definition, input]);
  const previewBlocked = errors.length ? `Fix ${errors.length} problem${errors.length === 1 ? "" : "s"} to see a preview.` : null;

  const currentVersion = versions.find((v) => v.id === workflow.currentVersionId) ?? null;
  const published = currentVersion?.definition ? canonical(currentVersion.definition) : null;
  const draftDef = validation.definition ? canonical(validation.definition) : null;
  const unpublished = !currentVersion ? graph.nodes.length > 0 : draftDef !== published;

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const edit = useCallback((fn: (g: BuilderGraph) => BuilderGraph) => { setGraph(fn); setNotice(null); }, []);
  const say = (tone: "ok" | "bad", text: string) => setNotice({ tone, text });

  const onInsert = (where: Where, index: number, kind: InsertKind) => {
    const node = kind.type === "action" ? newAction(graph, kind.action) : newBranch(graph);
    edit((g) => insertNode(g, where, index, node));
    setSelected(node.id);
  };
  const onRemove = (id: string) => { edit((g) => removeNode(g, id)); setSelected(null); };

  const run = (job: () => Promise<void>) => start(async () => { try { await job(); } catch { say("bad", "The request failed. Check your connection and try again."); } });

  const doSave = () => run(async () => {
    const r = await saveDraft(workflow.id, graph, revision);
    if (r.ok) { setRevision(r.revision); setSavedCanon(canonical(graph)); say("ok", "Draft saved."); }
    else { say("bad", r.message); setConflict(!!r.conflict); }
  });

  const doPublish = (activate: boolean) => run(async () => {
    const r = await publishWorkflow(workflow.id, graph, revision, activate);
    if (r.ok) {
      setRevision(r.revision); setSavedCanon(canonical(graph));
      say("ok", r.unchanged ? `No changes since version ${r.version}${activate ? "; workflow activated." : "."}` : `Published version ${r.version}${activate ? " and activated the workflow." : "."}`);
      router.refresh();
    } else { say("bad", r.message); setConflict(!!r.conflict); }
  });

  const doStatus = (s: "active" | "disabled") => run(async () => {
    const r = await setWorkflowStatus(workflow.id, s);
    if (r.ok) { say("ok", s === "active" ? "Workflow is active." : "Workflow is disabled; new runs are blocked."); router.refresh(); } else say("bad", r.message);
  });

  const doOpenVersion = (versionId: string) => run(async () => {
    const r = await restoreVersionToDraft(workflow.id, versionId, revision);
    if (r.ok) { setGraph(r.graph); setRevision(r.revision); setSavedCanon(canonical(r.graph)); setSelected(null); say("ok", "Version opened as the draft. Publish to make it a new version."); router.refresh(); }
    else { say("bad", r.message); setConflict(!!r.conflict); }
  });

  const doMakeCurrent = (versionId: string) => run(async () => {
    const r = await makeVersionCurrent(workflow.id, versionId);
    if (r.ok) { say("ok", "That version is now the one new runs use."); router.refresh(); } else say("bad", r.message);
  });

  const doRun = () => run(async () => {
    const r = await runWorkflowNow(workflow.id, inputText, requestKey);
    setConfirmRun(false); setRequestKey(crypto.randomUUID());
    if (r.ok) { say(r.outcome === "failed" ? "bad" : "ok", r.outcome === "completed" ? "Run completed." : r.detail ?? `Run ${r.outcome}.`); setTab("history"); router.refresh(); }
    else say("bad", r.message);
  });

  const doArchive = () => run(async () => {
    if (!window.confirm("Archive this workflow? It stops running and disappears from the list. Its history is kept.")) return;
    const r = await archiveWorkflow(workflow.id);
    if (r.ok) router.push("/workflows"); else say("bad", r.message);
  });

  const nodeIssues = validation.issues;
  const canPublish = errors.length === 0 && !pending && !conflict && graph.nodes.length > 0 && TRIGGER_CATALOG[graph.trigger.kind].available;
  const isActive = workflow.status === "active";

  return (
    <div className="space-y-4">
      <header className="card flex flex-wrap items-center gap-x-3 gap-y-2 p-3 sm:p-4">
        {wsTag}
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight sm:text-xl">{workflow.name}</h1>
        <Badge tone={statusTone[workflow.status] ?? "default"}>{workflow.status}</Badge>
        <Badge>{currentVersion ? `published v${currentVersion.version}` : "not published"}</Badge>
        {dirty ? <Badge tone="warn">unsaved changes</Badge> : unpublished ? <Badge tone="lav">draft differs from published</Badge> : <Badge tone="ok">up to date</Badge>}
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <button type="button" className="btn-ghost" onClick={doSave} disabled={!dirty || pending || conflict}><Save className="size-4" />Save draft</button>
          <button type="button" className="btn-primary" onClick={() => doPublish(false)} disabled={!canPublish || (!dirty && !unpublished)}
            title={errors.length ? "Fix the problems first" : undefined}><Rocket className="size-4" />Publish</button>
          {!isActive ? (
            <button type="button" className="btn-ghost" onClick={() => (unpublished || dirty ? doPublish(true) : doStatus("active"))}
              disabled={pending || conflict || (!currentVersion && !canPublish) || ((unpublished || dirty) && !canPublish)}>
              <CheckCircle2 className="size-4" />{unpublished || dirty ? "Publish & activate" : "Activate"}
            </button>
          ) : (
            <button type="button" className="btn-ghost" onClick={() => doStatus("disabled")} disabled={pending}>Disable</button>
          )}
          <button type="button" className="btn-ghost" onClick={() => setConfirmRun(true)} disabled={!isActive || pending || !!inputError}
            title={isActive ? undefined : "Activate the workflow to run it"}><Play className="size-4" />Run now</button>
        </div>
      </header>

      {conflict && (
        <p role="alert" className="rounded-lg border border-bad/40 px-3 py-2 text-sm text-bad">
          This draft was changed somewhere else. Your edits here are not saved. <button className="underline" onClick={() => window.location.reload()}>Reload</button> to get the latest, then redo your changes.
        </p>
      )}
      {notice && <p role="status" className={clsx("rounded-lg border px-3 py-2 text-sm", notice.tone === "ok" ? "border-ok/30 text-ok" : "border-bad/40 text-bad")}>{notice.text}</p>}
      {confirmRun && (
        <div role="alertdialog" aria-label="Confirm run" className="card border-warn/40 p-4">
          <p className="text-sm">This really runs the <strong>published version {currentVersion?.version}</strong> with the input from the Preview tab. Steps such as “Create task” change real data.
            {dirty || unpublished ? " Your unpublished edits are NOT part of this run." : ""}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn-primary" onClick={doRun} disabled={pending}>{pending ? "Running…" : "Run it"}</button>
            <button type="button" className="btn-ghost" onClick={() => setConfirmRun(false)} disabled={pending}>Cancel</button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card title={`Flow · ${validation.issues.length ? `${errors.length} problem${errors.length === 1 ? "" : "s"}` : "no problems"}`} className="min-h-72">
          <Canvas graph={graph} selected={selected} issues={nodeIssues} onSelect={setSelected} onInsert={onInsert} />
          {validation.issues.filter((i) => !i.nodeId).length > 0 && (
            <ul className="mx-auto mt-4 max-w-2xl space-y-1" role="status">
              {validation.issues.filter((i) => !i.nodeId).map((i, n) => <li key={n} className="text-xs text-warn">{i.message}</li>)}
            </ul>
          )}
        </Card>
        <Card title="Settings" className="lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
          {selected ? (
            <Inspector graph={graph} selected={selected} issues={nodeIssues}
              onTrigger={(k, filter, schedule) => { edit((g) => setTrigger(g, { kind: k, filter, ...(schedule ? { schedule } : {}) })); if (k !== graph.trigger.kind) setInputText(sampleFor(k)); }}
              onPatch={(id, patch) => edit((g) => updateNode(g, id, patch as Partial<ActionNode> & Partial<BranchNode>))}
              onRename={(id, key) => edit((g) => renameKey(g, id, key))}
              onMove={(id, d) => edit((g) => moveNode(g, id, d))} onFlip={(id) => edit((g) => flipLane(g, id))} onRemove={onRemove} />
          ) : <p className="text-sm text-fog-400">Select the trigger or a step to edit it. Use the + buttons to add steps.</p>}
        </Card>
      </div>

      <Card>
        <div role="tablist" aria-label="Workflow details" className="mb-4 flex gap-1 border-b border-ink-800">
          {([["preview", "Preview"], ["versions", `Versions (${versions.length})`], ["history", `Run history (${executions.length})`]] as [Tab, string][]).map(([k, label]) => (
            <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
              className={clsx("-mb-px border-b-2 px-3 py-2 text-sm transition", tab === k ? "border-lav-400 text-fog-100" : "border-transparent text-fog-400 hover:text-fog-100")}>{label}</button>
          ))}
        </div>
        <div role="tabpanel">
          {tab === "preview" && <PreviewPanel preview={preview} blocked={previewBlocked} inputText={inputText} setInputText={setInputText} inputError={inputError} onReset={() => setInputText(sampleFor(graph.trigger.kind))} />}
          {tab === "versions" && <VersionsPanel versions={versions} currentId={workflow.currentVersionId} busy={pending} dirtyNote={dirty} onOpen={doOpenVersion} onMakeCurrent={doMakeCurrent} />}
          {tab === "history" && <HistoryPanel executions={executions} />}
        </div>
      </Card>

      <div className="text-right"><button type="button" className="text-xs text-fog-400 hover:text-bad" onClick={doArchive}>Archive this workflow</button></div>
    </div>
  );
}

