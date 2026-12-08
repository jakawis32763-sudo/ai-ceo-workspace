"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { WORK_STATUSES } from "@/lib/labels";
import { formToObject, projectSchema, taskSchema, zodErrors, type FormState } from "@/lib/validation";

function refresh() { revalidatePath("/projects"); revalidatePath("/dashboard"); }

export async function createProject(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const parsed = projectSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { error } = await supabase.from("projects").insert(parsed.data);
  if (error) return dbError(error);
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
  const { error } = await supabase.from("tasks").insert(parsed.data);
  if (error) return dbError(error);
  refresh();
  return { ok: true, message: "Task added." };
}

export async function setStatus(fd: FormData) {
  const { supabase } = await getAppContext();
  const table = fd.get("table") === "projects" ? "projects" : "tasks";
  const status = String(fd.get("status"));
  if (!(WORK_STATUSES as string[]).includes(status)) return;
  await supabase.from(table).update({ status }).eq("id", String(fd.get("id")));
  refresh();
}

/** Used by drag-and-drop. Returns whether the database accepted the change. */
export async function moveCard(table: "projects" | "tasks", id: string, status: string): Promise<{ ok: boolean }> {
  if (table !== "projects" && table !== "tasks") return { ok: false };
  if (!(WORK_STATUSES as string[]).includes(status)) return { ok: false };
  const { supabase } = await getAppContext();
  const { data, error } = await supabase.from(table).update({ status }).eq("id", id).select("id");
  if (error || !data?.length) return { ok: false };
  refresh();
  return { ok: true };
}
