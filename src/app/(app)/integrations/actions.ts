"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { endpointSecret, hasUsableMasterSecret } from "@/lib/security/secrets";
import type { FormState } from "@/lib/validation";

const createSchema = z.object({ workspace_id: z.uuid(), workflow_id: z.uuid(), name: z.string().trim().min(1).max(80) });

export async function createEndpoint(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const p = createSchema.safeParse({ workspace_id: fd.get("workspace_id"), workflow_id: fd.get("workflow_id"), name: fd.get("name") });
  if (!p.success) return { message: "Choose a workspace and workflow and give the endpoint a name." };
  const { data: wf } = await supabase.from("workflows").select("id").eq("id", p.data.workflow_id).eq("workspace_id", p.data.workspace_id).is("deleted_at", null).maybeSingle();
  if (!wf) return { message: "That workflow does not belong to this workspace." };
  const { error } = await supabase.from("integration_endpoints").insert(p.data);
  if (error) return error.code === "42501" ? { message: "Only a workspace admin can create endpoints." } : dbError(error);
  revalidatePath("/integrations");
  return { ok: true, message: "Endpoint created. Reveal its secret to configure the sender." };
}

/** Admin-only and audited by the database function. The secret is derived on the server and shown once in the response. */
export async function revealSecret(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = z.uuid().safeParse(fd.get("id"));
  if (!id.success) return { message: "Invalid request." };
  const master = process.env.WEBHOOK_MASTER_SECRET;
  if (!hasUsableMasterSecret(master)) return { message: "WEBHOOK_MASTER_SECRET is not configured on the server (at least 32 characters)." };
  const { data, error } = await supabase.rpc("integration_endpoint_reveal", { p_endpoint: id.data });
  if (error) return error.code === "42501" ? { message: "Only a workspace admin can reveal a secret." } : { message: "Could not reveal the secret." };
  return { ok: true, message: `Signing secret (copy it now; it is not stored): ${endpointSecret(master, id.data, Number(data))}` };
}

export async function rotateSecret(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = z.uuid().safeParse(fd.get("id"));
  if (!id.success) return { message: "Invalid request." };
  const { data: cur } = await supabase.from("integration_endpoints").select("secret_version,status").eq("id", id.data).maybeSingle();
  if (!cur || cur.status !== "active") return { message: "Endpoint not found or already revoked." };
  const { data, error } = await supabase.from("integration_endpoints").update({ secret_version: cur.secret_version + 1 }).eq("id", id.data).eq("secret_version", cur.secret_version).select("id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Nothing changed. Try again." };
  revalidatePath("/integrations");
  return { ok: true, message: "Secret rotated. The old secret stops working immediately; reveal the new one and update the sender." };
}

export async function revokeEndpoint(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const id = z.uuid().safeParse(fd.get("id"));
  if (!id.success) return { message: "Invalid request." };
  const { data, error } = await supabase.from("integration_endpoints").update({ status: "revoked" }).eq("id", id.data).eq("status", "active").select("id");
  if (error) return dbError(error);
  if (!data?.length) return { message: "Nothing changed. The endpoint may already be revoked, or you are not an admin here." };
  revalidatePath("/integrations");
  return { ok: true, message: "Endpoint revoked. It can no longer be used." };
}
