"use server";

import { revalidatePath } from "next/cache";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { todayISO } from "@/lib/format";
import { formToObject, ledgerSchema, zodErrors, type FormState } from "@/lib/validation";

function refresh() { revalidatePath("/finance"); revalidatePath("/dashboard"); }

export async function createEntry(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const parsed = ledgerSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const recurring = fd.get("$recurring_item_id");
  const { error } = await supabase.from("ledger_entries").insert({
    ...parsed.data,
    recurring_item_id: typeof recurring === "string" && recurring ? recurring : null,
  });
  if (error) return dbError(error);
  refresh();
  return { ok: true, message: "Entry recorded." };
}

export async function settleEntry(fd: FormData) {
  const { supabase } = await getAppContext();
  const date = String(fd.get("settled_date") || todayISO());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  await supabase.from("ledger_entries").update({ status: "settled", settled_date: date }).eq("id", String(fd.get("id"))).eq("status", "expected");
  refresh();
}

export async function cancelEntry(fd: FormData) {
  const { supabase } = await getAppContext();
  await supabase.from("ledger_entries").update({ status: "cancelled" }).eq("id", String(fd.get("id")));
  refresh();
}
