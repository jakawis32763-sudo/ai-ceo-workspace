"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { formToObject, workspaceDetailsSchema, zodErrors, type FormState } from "@/lib/validation";

export async function saveWorkspaceDetails(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const parsed = workspaceDetailsSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { data, error } = await supabase.from("workspaces").update(parsed.data).eq("id", String(fd.get("$id"))).select("id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Only workspace admins can change these details." };
  revalidatePath("/settings");
  return { ok: true, message: "Saved." };
}

export async function toggleDemo(fd: FormData) {
  const { supabase, org } = await getAppContext();
  const fn = fd.get("on") === "1" ? "load_demo_data" : "clear_demo_data";
  await supabase.rpc(fn, { p_org: org.id });
  revalidatePath("/", "layout");
}
