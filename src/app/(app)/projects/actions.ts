"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { WORK_STATUSES } from "@/lib/labels";
import { emitEvent } from "@/lib/workflows/events";
import { formToObject, projectSchema, taskSchema, zodErrors, type FormState } from "@/lib/validation";

/** Moving a task to "completed" is an event; the event id includes the status so a re-open and re-complete fires again only via a new transition. */
async function emitTaskStatus(supabase: Awaited<ReturnType<typeof getAppContext>>["supabase"], id: string, workspaceId: string, status: string) {
  if (status !== "completed") return;
  const { data: t } = await supabase.from("tasks").select("title,priority,project_id,completed_at").eq("id", id).maybeSingle();
  if (!t) return;
  await emitEvent(supabase, { kind: "task_completed", workspaceId, eventId: `${id}:${t.completed_at ?? "done"}`, payload: { id, title: t.title, priority: t.priority, projectId: t.project_id ?? "" } });
}

function refresh() { revalidatePath("/projects"); revalidatePath("/dashboard"); }

export async function createProject(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const parsed = projectSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { data: row, error } = await supabase.from("projects").insert(parsed.data).select("id,workspace_id,name,status").single();
  if (error) return dbError(error);
  if (row) await emitEvent(supabase, { kind: "project_created", workspaceId: row.workspace_id, eventId: row.id, payload: { id: row.id, name: row.name, status: row.status } });
  refresh();
  return { ok: true, message: "Project created." };
}

export async function createTask(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const raw = formToObject(fd);
  // A task attached to a project inherits the project's workspace.
  if (raw.project_id) {
    const { data: p } = await supabase.from("projects").select("workspace_id").eq("id", String(raw.project_id)).maybeSingle();
    if (p) raw.workspace_id = p.workspace_id;
  }
  const parsed = taskSchema.safeParse(raw);
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { data: row, error } = await supabase.from("tasks").insert(parsed.data).select("id,workspace_id,title,priority,project_id").single();
  if (error) return dbError(error);
  if (row) await emitEvent(supabase, { kind: "task_created", workspaceId: row.workspace_id, eventId: row.id, payload: { id: row.id, title: row.title, priority: row.priority, projectId: row.project_id ?? "" } });
  refresh();
  return { ok: true, message: "Task added." };
}

export async function setStatus(fd: FormData) {
  const { supabase } = await getAppContext();
  const table = fd.get("table") === "projects" ? "projects" : "tasks";
  const status = String(fd.get("status"));
  if (!(WORK_STATUSES as string[]).includes(status)) return;
  const { data } = await supabase.from(table).update({ status }).eq("id", String(fd.get("id"))).select("id,workspace_id").maybeSingle();
  if (data && table === "tasks") await emitTaskStatus(supabase, data.id, data.workspace_id, status);
  refresh();
}

/** Used by drag-and-drop. Returns whether the database accepted the change. */
export async function moveCard(table: "projects" | "tasks", id: string, status: string): Promise<{ ok: boolean }> {
  if (table !== "projects" && table !== "tasks") return { ok: false };
  if (!(WORK_STATUSES as string[]).includes(status)) return { ok: false };
  const { supabase } = await getAppContext();
  const { data, error } = await supabase.from(table).update({ status }).eq("id", id).select("id,workspace_id");
  if (error || !data?.length) return { ok: false };
  if (table === "tasks") await emitTaskStatus(supabase, data[0].id, data[0].workspace_id, status);
  refresh();
  return { ok: true };
}
