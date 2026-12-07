"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { SCOPE_COOKIE, getAppContext } from "@/lib/context";
import { createClient } from "@/lib/supabase/server";

export async function setScope(fd: FormData) {
  const { workspaces } = await getAppContext();
  const v = String(fd.get("scope") ?? "all");
  const valid = v === "all" || workspaces.some((w) => w.code === v);
  (await cookies()).set(SCOPE_COOKIE, valid ? v : "all", { path: "/", sameSite: "lax", httpOnly: true, maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
