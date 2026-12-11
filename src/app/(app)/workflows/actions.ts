"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getAppContext } from "@/lib/context";
import { formToObject, zodErrors, type FormState } from "@/lib/validation";
import {
  parseDefinition, publishVersion, runExecution, startManualExecution, supabaseStore, type JsonObject,
} from "@/lib/workflows";
import {
  TRIGGER_CATALOG, canonical, graphFromDefinition, graphSchema, validateGraph, type BuilderGraph, type Issue,
} from "@/lib/workflows/builder";

export type ActionResult<T extends object = object> = ({ ok: true } & T) | { ok: false; message: string; issues?: Issue[]; conflict?: boolean };

const fail = (message: string, extra: { issues?: Issue[]; conflict?: boolean } = {}): { ok: false; message: string; issues?: Issue[]; conflict?: boolean } =>
  ({ ok: false, message, ...extra });
const uuid = z.uuid();
const refresh = (id?: string) => { revalidatePath("/workflows"); if (id) revalidatePath(`/workflows/${id}`); };

function errMessage(e: { code?: string; message: string } | null): string | null {
  if (!e) return null;
  switch (e.code) {
    case "40001": return "This draft was changed in another tab or by someone else. Reload the page to continue.";
    case "42501": return "You do not have permission to change this workflow.";
    case "P0002": return "Workflow not found.";
    case "23505": return "A workflow with this name already exists in this workspace.";
    case "23514": return `Not allowed: ${e.message}`;
    default: console.error("[workflows]", e.code, e.message); return "Something went wrong. Please try again.";
  }
}

export async function createWorkflow(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, workspaces } = await getAppContext();
  const parsed = z.object({ name: z.string().trim().min(1, "Give the workflow a name").max(120), workspace: z.string().min(1) })
    .safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const ws = workspaces.find((w) => w.code === parsed.data.workspace);
  if (!ws) return { errors: { workspace: "Choose a workspace" } };
  const { data, error } = await supabase.from("workflows").insert({ workspace_id: ws.id, name: parsed.data.name }).select("id").single();
  const m = errMessage(error); if (m) return { message: m };
  refresh();
  redirect(`/workflows/${data!.id}`);
}

export async function saveDraft(workflowId: string, rawGraph: unknown, expectedRevision: number): Promise<ActionResult<{ revision: number }>> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success) return fail("Invalid workflow.");
  const g = graphSchema.safeParse(rawGraph);
  if (!g.success) return fail("The editor document is not valid and was not saved.");
  const { data, error } = await supabase.rpc("save_workflow_draft", { p_workflow: workflowId, p_graph: g.data, p_expected: expectedRevision });
  const m = errMessage(error); if (m) return fail(m, { conflict: error?.code === "40001" });
  return { ok: true, revision: data as number };
}

/** Validate -> store draft -> publish an immutable version -> sync the trigger -> optionally activate. */
export async function publishWorkflow(workflowId: string, rawGraph: unknown, expectedRevision: number, activate: boolean):
  Promise<ActionResult<{ revision: number; version: number | null; unchanged: boolean }>> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success) return fail("Invalid workflow.");
  const g = graphSchema.safeParse(rawGraph);
  if (!g.success) return fail("The editor document is not valid and was not published.");
  const graph = g.data as BuilderGraph;

  const { issues, compiled, definition } = validateGraph(graph);
  const errors = issues.filter((i) => i.severity === "error");
  if (errors.length || !definition) return fail(`Fix ${errors.length || 1} problem${errors.length === 1 ? "" : "s"} before publishing.`, { issues });
  if (!TRIGGER_CATALOG[graph.trigger.kind].available) return fail(`The "${TRIGGER_CATALOG[graph.trigger.kind].label}" trigger is not available yet.`);

  const { data: wf, error: wfErr } = await supabase.from("workflows").select("id,status,current_version_id").eq("id", workflowId).is("deleted_at", null).maybeSingle();
  const wm = errMessage(wfErr); if (wm) return fail(wm);
  if (!wf) return fail("Workflow not found.");

  const saved = await supabase.rpc("save_workflow_draft", { p_workflow: workflowId, p_graph: graph, p_expected: expectedRevision });
  const sm = errMessage(saved.error); if (sm) return fail(sm, { conflict: saved.error?.code === "40001" });
  const revision = saved.data as number;

  // No change since the current version -> do not create a duplicate version.
  let unchanged = false;
  let version: number | null = null;
  if (wf.current_version_id) {
    const { data: cur } = await supabase.from("workflow_versions").select("version,definition").eq("id", wf.current_version_id).maybeSingle();
    const curParsed = cur ? parseDefinition(cur.definition) : null;
    if (cur && curParsed?.ok && canonical(curParsed.definition) === canonical(definition)) { unchanged = true; version = cur.version; }
  }
  if (!unchanged) {
    const pub = await publishVersion(supabase, workflowId, compiled.definition, false);
    if (!pub.ok) return fail(pub.errors.join(" "));
    version = pub.version;
  }

  // One trigger row per workflow, managed by the builder. Editors may update it; nothing is deleted.
  const { data: existing } = await supabase.from("workflow_triggers").select("id").eq("workflow_id", workflowId).order("created_at").limit(1).maybeSingle();
  const trig = { kind: compiled.trigger.kind, config: compiled.trigger.config, enabled: true };
  const { error: tErr } = existing
    ? await supabase.from("workflow_triggers").update(trig).eq("id", existing.id)
    : await supabase.from("workflow_triggers").insert({ ...trig, workflow_id: workflowId, workspace_id: (await supabase.from("workflows").select("workspace_id").eq("id", workflowId).single()).data?.workspace_id });
  const tm = errMessage(tErr); if (tm) return fail(`Version ${version} was published, but its trigger could not be saved: ${tm}`);

  if (activate && wf.status !== "active") {
    const { error } = await supabase.from("workflows").update({ status: "active" }).eq("id", workflowId);
    const am = errMessage(error); if (am) return fail(`Version ${version} was published, but activation failed: ${am}`);
  }
  refresh(workflowId);
  return { ok: true, revision, version, unchanged };
}

export async function setWorkflowStatus(workflowId: string, status: "active" | "disabled"): Promise<ActionResult> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success || !["active", "disabled"].includes(status)) return fail("Invalid request.");
  const { data: wf } = await supabase.from("workflows").select("current_version_id").eq("id", workflowId).is("deleted_at", null).maybeSingle();
  if (!wf) return fail("Workflow not found.");
  if (status === "active" && !wf.current_version_id) return fail("Publish a version before activating.");
  const { error } = await supabase.from("workflows").update({ status }).eq("id", workflowId);
  const m = errMessage(error); if (m) return fail(m);
  refresh(workflowId);
  return { ok: true };
}

/** Loads an old version into the draft (the version itself is never touched). */
export async function restoreVersionToDraft(workflowId: string, versionId: string, expectedRevision: number):
  Promise<ActionResult<{ graph: BuilderGraph; revision: number }>> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success || !uuid.safeParse(versionId).success) return fail("Invalid request.");
  const { data: v } = await supabase.from("workflow_versions").select("definition").eq("id", versionId).eq("workflow_id", workflowId).maybeSingle();
  if (!v) return fail("Version not found.");
  const parsed = parseDefinition(v.definition);
  if (!parsed.ok) return fail("That version uses actions that are no longer available, so it cannot be opened in the editor.");
  const { data: trig } = await supabase.from("workflow_triggers").select("kind,config").eq("workflow_id", workflowId).order("created_at").limit(1).maybeSingle();
  const graph = graphFromDefinition(parsed.definition, trig ?? undefined);
  const { data, error } = await supabase.rpc("save_workflow_draft", { p_workflow: workflowId, p_graph: graph, p_expected: expectedRevision, p_base_version: versionId });
  const m = errMessage(error); if (m) return fail(m, { conflict: error?.code === "40001" });
  refresh(workflowId);
  return { ok: true, graph, revision: data as number };
}

/** Rollback / promote: new executions use this version. Running executions keep the version they started with. */
export async function makeVersionCurrent(workflowId: string, versionId: string): Promise<ActionResult> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success || !uuid.safeParse(versionId).success) return fail("Invalid request.");
  const { data: v } = await supabase.from("workflow_versions").select("id").eq("id", versionId).eq("workflow_id", workflowId).maybeSingle();
  if (!v) return fail("Version not found.");
  const { error } = await supabase.from("workflows").update({ current_version_id: versionId }).eq("id", workflowId);
  const m = errMessage(error); if (m) return fail(m);
  refresh(workflowId);
  return { ok: true };
}

const runInput = z.string().max(65536).transform((s, ctx) => {
  try {
    const v = s.trim() === "" ? {} : JSON.parse(s);
    if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as JsonObject;
  } catch { ctx.addIssue({ code: "custom", message: "Input must be a JSON object, for example {\"who\":\"Fairy\"}." }); return z.NEVER; }
});

/** Really runs the CURRENT PUBLISHED version once. The caller's key makes a double submit harmless. */
export async function runWorkflowNow(workflowId: string, inputText: string, requestKey: string):
  Promise<ActionResult<{ executionId: string; created: boolean; outcome: string; detail?: string }>> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success || requestKey.length < 8 || requestKey.length > 100) return fail("Invalid request.");
  const input = runInput.safeParse(inputText);
  if (!input.success) return fail(input.error.issues[0].message);
  const { data: wf } = await supabase.from("workflows").select("status").eq("id", workflowId).is("deleted_at", null).maybeSingle();
  if (!wf) return fail("Workflow not found.");
  if (wf.status !== "active") return fail("Only an active workflow can run. Publish and activate it first.");
  try {
    const q = await startManualExecution(supabase, workflowId, { idempotencyKey: requestKey, input: input.data });
    if (!q.created) return { ok: true, ...q, outcome: "duplicate", detail: "This request was already submitted; nothing new was started." };
    const r = await runExecution(supabaseStore(supabase), q.executionId, { worker: `web-${randomUUID()}`, supabase });
    refresh(workflowId);
    const detail = r.status === "failed" ? r.error : r.status === "retry_scheduled" ? `Step "${r.step}" failed and will be retried at ${r.runAfter.toISOString()}. Nothing retries automatically yet (no scheduler in this milestone).` : undefined;
    return { ok: true, ...q, outcome: r.status, detail };
  } catch (e) {
    console.error("[workflows] run failed", e);
    return fail(e instanceof Error && /not allowed|active|published/.test(e.message) ? e.message : "The run could not be started.");
  }
}

export async function archiveWorkflow(workflowId: string): Promise<ActionResult> {
  const { supabase } = await getAppContext();
  if (!uuid.safeParse(workflowId).success) return fail("Invalid request.");
  const { error } = await supabase.from("workflows").update({ deleted_at: new Date().toISOString(), status: "disabled" }).eq("id", workflowId);
  const m = errMessage(error); if (m) return fail(m);
  refresh();
  return { ok: true };
}

