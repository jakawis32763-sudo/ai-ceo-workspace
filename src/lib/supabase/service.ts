import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

/**
 * Service-role client for the few server routes that run without a signed-in user (webhook intake, tick).
 * It bypasses RLS, so it may only call the `system_*` functions; nothing else should import it.
 * Returns null when the key is not configured, so callers can answer 503 instead of pretending to work.
 */
export function serviceClient(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || key.length < 20 || !publicEnv.supabaseUrl.startsWith("http")) return null;
  return createClient(publicEnv.supabaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
