import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Organization, Workspace } from "@/lib/types";

export const SCOPE_COOKIE = "ceo-scope";
export type Scope = "all" | string; // "all" or a workspace code (A/B/C/D…)

/**
 * Per-request application context: signed-in user, organization, the
 * workspaces RLS lets them see, and the active scope from the switcher.
 */
export const getAppContext = cache(async () => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  let { data: org } = await supabase.from("organizations").select("id,name,owner_id,demo_mode").limit(1).maybeSingle<Organization>();
  if (!org) {
    // First sign-in: create organization + four workspaces + initial brands.
    const { error } = await supabase.rpc("bootstrap_owner", { p_org_name: "AI CEO Workspace" });
    if (error) throw new Error(`Workspace bootstrap failed: ${error.message}`);
    ({ data: org } = await supabase.from("organizations").select("id,name,owner_id,demo_mode").limit(1).maybeSingle<Organization>());
    if (!org) throw new Error("Organization not found after bootstrap");
  }

  const { data: ws, error: wsErr } = await supabase
    .from("workspaces").select("*").eq("org_id", org.id).eq("is_active", true).order("sort_order");
  if (wsErr) throw new Error(wsErr.message);
  const workspaces = (ws ?? []) as Workspace[];

  const raw = (await cookies()).get(SCOPE_COOKIE)?.value ?? "all";
  const scoped = raw === "all" ? null : workspaces.find((w) => w.code === raw) ?? null;
  const scope: Scope = scoped ? scoped.code : "all";
  const scopeIds = scoped ? [scoped.id] : workspaces.map((w) => w.id);

  return {
    supabase, user, org, workspaces, scope, scopeIds,
    scopedWorkspace: scoped,
    demoMode: org.demo_mode,
    isOwner: org.owner_id === user.id,
    wsById: new Map(workspaces.map((w) => [w.id, w])),
  };
});

export type AppContext = Awaited<ReturnType<typeof getAppContext>>;

/** Excludes demo rows unless demo mode is on. Works on any PostgREST filter builder. */
export function hideDemo<Q>(q: Q, demoMode: boolean): Q {
  return demoMode ? q : ((q as unknown as { eq: (c: string, v: boolean) => unknown }).eq("is_demo", false) as Q);
}
