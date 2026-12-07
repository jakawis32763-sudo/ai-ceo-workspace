"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { brandSchema, formToObject, zodErrors, type FormState } from "@/lib/validation";

export async function saveBrand(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = fd.get("$id") as string | null;
  const parsed = brandSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { error } = id
    ? await supabase.from("brands").update(parsed.data).eq("id", id)
    : await supabase.from("brands").insert(parsed.data);
  if (error) return dbError(error);
  revalidatePath("/brands");
  revalidatePath("/dashboard");
  if (id) { revalidatePath(`/brands/${id}`); return { ok: true, message: "Brand saved." }; }
  return { ok: true, message: "Brand created." };
}

/** Owner decision for brands awaiting confirmation (e.g. The Trust Home). */
export async function decideBrand(fd: FormData) {
  const { supabase } = await getAppContext();
  const id = String(fd.get("id"));
  const decision = fd.get("decision") === "activate" ? "active" : "inactive";
  await supabase.from("brands").update({ status: decision }).eq("id", id).eq("status", "pending_confirmation");
  revalidatePath("/brands");
  revalidatePath("/dashboard");
  redirect("/brands");
}
