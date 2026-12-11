"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { BUSINESSES, businessKeyOf, profileSchema } from "@/lib/business/registry";
import type { FormState } from "@/lib/validation";

const roleSchema = z.enum(["admin", "editor", "viewer"]);

export async function saveBusinessProfile(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, workspaces } = await getAppContext();
  const ws = workspaces.find((w) => w.id === String(fd.get("workspace_id")));
  const key = ws ? businessKeyOf(ws) : null;
  if (!ws || !key) return { message: "Unknown business." };
  const raw: Record<string, unknown> = {};
  for (const f of BUSINESSES[key].fields) raw[f.name] = fd.get(f.name) ?? "";
  const parsed = profileSchema(key).safeParse(raw);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const i of parsed.error.issues) errors[String(i.path[0] ?? "form")] = i.message;
    return { errors };
  }
  const clean = Object.fromEntries(Object.entries(parsed.data as Record<string, unknown>).filter(([, v]) => v !== undefined));
  const { error } = await supabase.rpc("set_workspace_profile", { p_ws: ws.id, p_profile: clean });
  if (error) return error.code === "42501" ? { message: "Only a workspace admin can change the business profile." } : dbError(error);
  revalidatePath(`/businesses/${ws.code}`); revalidatePath("/reports");
  return { ok: true, message: "Saved." };
}

export async function addMember(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, workspaces } = await getAppContext();
  const ws = workspaces.find((w) => w.id === String(fd.get("workspace_id")));
  const email = z.string().trim().email().max(200).safeParse(fd.get("email"));
  const role = roleSchema.safeParse(fd.get("role"));
  if (!ws) return { message: "Unknown business." };
  if (!email.success) return { errors: { email: "Enter a valid e-mail address." } };
  if (!role.success) return { errors: { role: "Choose a role." } };
  const { data, error } = await supabase.rpc("add_workspace_member", { p_ws: ws.id, p_email: email.data, p_role: role.data });
  if (error) {
    if (error.code === "42501") return { message: error.message.includes("admin") ? "Only an organisation admin can grant admin." : "You cannot manage members here." };
    if (error.code === "23505") return { message: "This person already has access to every business." };
    return dbError(error);
  }
  revalidatePath(`/businesses/${ws.code}`);
  return data ? { ok: true, message: "Member added." }
    : { message: "No account with that e-mail yet. Ask them to sign up first, then add them." };
}

export async function changeMemberRole(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, workspaces } = await getAppContext();
  const ws = workspaces.find((w) => w.id === String(fd.get("workspace_id")));
  const uid = z.uuid().safeParse(fd.get("user_id")); const role = roleSchema.safeParse(fd.get("role"));
  if (!ws || !uid.success || !role.success) return { message: "Invalid request." };
  const { data, error } = await supabase.from("workspace_members").update({ role: role.data }).eq("workspace_id", ws.id).eq("user_id", uid.data).select("user_id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Nothing changed. You may not be allowed to change this member." };
  revalidatePath(`/businesses/${ws.code}`);
  return { ok: true, message: "Role updated." };
}

export async function removeMember(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, workspaces } = await getAppContext();
  const ws = workspaces.find((w) => w.id === String(fd.get("workspace_id")));
  const uid = z.uuid().safeParse(fd.get("user_id"));
  if (!ws || !uid.success) return { message: "Invalid request." };
  const { data, error } = await supabase.from("workspace_members").delete().eq("workspace_id", ws.id).eq("user_id", uid.data).select("user_id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Nothing removed. You may not be allowed to remove this member." };
  revalidatePath(`/businesses/${ws.code}`);
  return { ok: true, message: "Member removed." };
}
