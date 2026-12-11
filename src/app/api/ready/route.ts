import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

export const dynamic = "force-dynamic";
/**
 * Readiness: can this deployment reach its database, and are the optional features configured?
 * Reports booleans only: never values, hostnames or error text.
 */
export async function GET() {
  const checks = {
    database: false,
    serviceKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
    webhookSecret: (process.env.WEBHOOK_MASTER_SECRET ?? "").length >= 32,
    cronSecret: (process.env.CRON_SECRET ?? "").length >= 16,
    ai: !!process.env.ANTHROPIC_API_KEY,
  };
  if (isSupabaseConfigured()) {
    try {
      const c = createClient(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey, { auth: { persistSession: false } });
      const { error } = await c.from("organizations").select("id", { head: true, count: "exact" }).limit(1);
      checks.database = !error;
    } catch { checks.database = false; }
  }
  const ready = checks.database;
  return NextResponse.json({ ok: ready, checks }, { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
