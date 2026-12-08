"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { formToObject, memorySchema, zodErrors, type FormState } from "@/lib/validation";

export async function saveMemory(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const parsed = memorySchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const id = fd.get("$id") as string | null;
  const { error } = id
    ? await supabase.from("memories").update({ category: parsed.data.category, content: parsed.data.content }).eq("id", id)
    // what the owner types is an owner statement, so it is approved straight away
    : await supabase.from("memories").insert({ ...parsed.data, source: "owner_statement", status: "approved" });
  if (error) return dbError(error);
  revalidatePath("/memory");
  return { ok: true, message: id ? "Updated." : "Saved." };
}

export async function setMemoryStatus(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const status = String(fd.get("status"));
  if (!["approved", "rejected", "retired"].includes(status)) return { message: "Invalid status." };
  const { error } = await supabase.from("memories").update({ status }).eq("id", String(fd.get("id")));
  if (error) return dbError(error);
  revalidatePath("/memory");
  return { ok: true };
}

export async function deleteMemory(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const { data, error } = await supabase.from("memories").delete().eq("id", String(fd.get("id"))).select("id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Only an owner or admin can delete memories." };
  revalidatePath("/memory");
  return { ok: true };
}
