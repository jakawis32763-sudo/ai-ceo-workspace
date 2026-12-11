import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

export type LimitResult = { allowed: boolean; remaining: number; retryAfterSeconds: number } | { error: true };

/**
 * Fixed-window limiter backed by the database, so every serverless instance shares one counter.
 * Callers must treat `{error:true}` as "deny" for unauthenticated intake (fail closed).
 */
export async function rateLimit(client: Pick<SupabaseClient, "rpc">, bucket: string, limit: number, windowSeconds: number): Promise<LimitResult> {
  try {
    const { data, error } = await client.rpc("system_rate_limit_hit", { p_bucket: bucket.slice(0, 200), p_limit: limit, p_window_seconds: windowSeconds });
    if (error) return { error: true };
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { error: true };
    return { allowed: !!row.allowed, remaining: Number(row.remaining), retryAfterSeconds: Number(row.retry_after_seconds) };
  } catch { return { error: true }; }
}

/** Client address as a salted hash: enough to throttle, nothing personal stored. */
export function clientKey(headers: Headers, salt = "rl"): string {
  const ip = (headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 24);
}
