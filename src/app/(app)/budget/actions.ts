"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { budgetSchema, formToObject, zodErrors, type FormState } from "@/lib/validation";

/** Only the owner can change the AI budget (also enforced by the database). Nothing ever raises it automatically. */
export async function saveBudget(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase, org, isOwner } = await getAppContext();
  if (!isOwner) return { message: "Only the owner can change the AI budget." };
  const parsed = budgetSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const { error } = await supabase.from("ai_budget_settings").upsert({ org_id: org.id, ...parsed.data }, { onConflict: "org_id" });
  if (error) return dbError(error);
  revalidatePath("/budget");
  revalidatePath("/dashboard");
  return { ok: true, message: "Budget saved." };
}
