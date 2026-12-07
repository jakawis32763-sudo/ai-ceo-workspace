"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { clientSchema, formToObject, zodErrors, type FormState } from "@/lib/validation";

export async function saveClient(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = fd.get("$id") as string | null;
  const parsed = clientSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { error } = id
    ? await supabase.from("clients").update(parsed.data).eq("id", id)
    : await supabase.from("clients").insert(parsed.data);
  if (error) return dbError(error);
  revalidatePath("/clients");
  revalidatePath("/dashboard");
  if (id) redirect("/clients");
  return { ok: true, message: "Client saved." };
}

export async function deleteClient(fd: FormData) {
  const { supabase } = await getAppContext();
  const id = String(fd.get("id"));
  const { error } = await supabase.from("clients").delete().eq("id", id);
  if (error) redirect(`/clients/${id}?error=${encodeURIComponent(dbError(error).message ?? "Delete failed")}`);
  revalidatePath("/clients");
  redirect("/clients");
}
