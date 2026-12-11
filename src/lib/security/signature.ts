import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed webhook scheme (documented in docs/15):
 *   X-Timestamp: unix seconds        X-Signature: sha256=<hex>
 *   signature = HMAC-SHA256(secret, `${timestamp}.${rawBody}`)
 * The timestamp is part of the signed text, so a captured request cannot be replayed outside the tolerance window.
 */
export const SIGNATURE_PREFIX = "sha256=";
export const DEFAULT_TOLERANCE_SECONDS = 300;

export function sign(secret: string, timestamp: number | string, rawBody: string): string {
  return SIGNATURE_PREFIX + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export type Verdict = { ok: true } | { ok: false; reason: "malformed" | "stale" | "bad_signature" };

export function verifySignature(a: { secret: string; timestamp: string | null; signature: string | null; rawBody: string; nowSeconds: number; toleranceSeconds?: number }): Verdict {
  if (!a.timestamp || !a.signature || !/^\d{9,12}$/.test(a.timestamp) || !/^sha256=[0-9a-f]{64}$/.test(a.signature)) return { ok: false, reason: "malformed" };
  const tol = a.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (Math.abs(a.nowSeconds - Number(a.timestamp)) > tol) return { ok: false, reason: "stale" };
  const expected = Buffer.from(sign(a.secret, a.timestamp, a.rawBody));
  const given = Buffer.from(a.signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? { ok: true } : { ok: false, reason: "bad_signature" };
}

/** Constant-time string comparison for bearer secrets (cron). Length differences leak nothing useful here. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHmac("sha256", "cmp").update(a).digest(), hb = createHmac("sha256", "cmp").update(b).digest();
  return timingSafeEqual(ha, hb);
}
