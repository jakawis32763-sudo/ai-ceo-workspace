import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getAppContext } from "@/lib/context";
import { parseDefinition } from "@/lib/workflows/schema";
import { emptyGraph, graphFromDefinition, graphSchema, type BuilderGraph } from "@/lib/workflows/builder";
import { WsTag } from "@/components/ui";
import { WorkflowEditor, type ExecutionView, type VersionView } from "./editor";

export const metadata = { title: "Workflow editor" };

export default async function WorkflowEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, wsById } = await getAppContext();

  const { data: wf } = await supabase.from("workflows").select("id,name,description,status,workspace_id,current_version_id,max_concurrency")
    .eq("id", id).is("deleted_at", null).maybeSingle();
  if (!wf) notFound();

  const [{ data: draft }, { data: versions }, { data: trig }, { data: execs }] = await Promise.all([
    supabase.from("workflow_drafts").select("graph,revision,base_version_id,updated_at").eq("workflow_id", id).maybeSingle(),
    supabase.from("workflow_versions").select("id,version,definition,created_at").eq("workflow_id", id).order("version", { ascending: false }).limit(50),
    supabase.from("workflow_triggers").select("kind,config").eq("workflow_id", id).order("created_at").limit(1).maybeSingle(),
    supabase.from("workflow_executions").select("id,status,trigger_kind,created_at,finished_at,error,version_id,attempts").eq("workflow_id", id).order("created_at", { ascending: false }).limit(10),
  ]);

  const versionViews: VersionView[] = (versions ?? []).map((v) => {
    const p = parseDefinition(v.definition);
    return { id: v.id, version: v.version, createdAt: v.created_at, definition: p.ok ? p.definition : null, stepCount: p.ok ? p.definition.steps.length : 0 };
  });
  const versionNo = new Map(versionViews.map((v) => [v.id, v.version]));

  const execIds = (execs ?? []).map((e) => e.id);
  const { data: stepRows } = execIds.length
    ? await supabase.from("workflow_step_runs").select("execution_id,step_key,position,action,status,attempt,error").in("execution_id", execIds).order("position")
    : { data: [] as { execution_id: string; step_key: string; position: number; action: string; status: string; attempt: number; error: string | null }[] };
  const executions: ExecutionView[] = (execs ?? []).map((e) => ({
    id: e.id, status: e.status, triggerKind: e.trigger_kind, createdAt: e.created_at, finishedAt: e.finished_at, error: e.error,
    version: versionNo.get(e.version_id) ?? null,
    steps: (stepRows ?? []).filter((s) => s.execution_id === e.id).map((s) => ({ key: s.step_key, action: s.action, status: s.status, attempt: s.attempt, error: s.error })),
  }));

  // Starting point: the saved draft, else the published version, else an empty flow.
  let graph: BuilderGraph = emptyGraph();
  let revision = 0;
  const g = draft ? graphSchema.safeParse(draft.graph) : null;
  if (draft && g?.success) { graph = g.data as BuilderGraph; revision = draft.revision; }
  else {
    if (draft) revision = draft.revision;                            // unreadable draft: keep the revision so a save replaces it
    const cur = versionViews.find((v) => v.id === wf.current_version_id);
    if (cur?.definition) graph = graphFromDefinition(cur.definition, trig ?? undefined);
  }

  return (
    <>
      <Link href="/workflows" className="mb-3 inline-flex items-center gap-1.5 text-xs text-fog-400 hover:text-fog-100"><ArrowLeft className="size-3.5" />All workflows</Link>
      <WorkflowEditor
        workflow={{ id: wf.id, name: wf.name, status: wf.status, currentVersionId: wf.current_version_id, workspaceCode: wsById.get(wf.workspace_id)?.code ?? "?", workspaceName: wsById.get(wf.workspace_id)?.name ?? "" }}
        initialGraph={graph} initialRevision={revision} versions={versionViews} executions={executions}
        wsTag={<WsTag code={wsById.get(wf.workspace_id)?.code ?? "?"} name={wsById.get(wf.workspace_id)?.name} />}
      />
    </>
  );
}
