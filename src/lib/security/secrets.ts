import { createHmac } from "node:crypto";

export const MIN_MASTER_SECRET_LENGTH = 32;
export const hasUsableMasterSecret = (m: string | undefined | null): m is string => typeof m === "string" && m.length >= MIN_MASTER_SECRET_LENGTH;

/**
 * Per-endpoint signing secret, derived, never stored: HMAC(master, "webhook:<endpoint>:<version>").
 * Rotating bumps the version in the database; a leaked endpoint secret does not expose the master or other endpoints.
 */
export function endpointSecret(master: string, endpointId: string, version: number): string {
  if (!hasUsableMasterSecret(master)) throw new Error("WEBHOOK_MASTER_SECRET is missing or too short");
  return createHmac("sha256", master).update(`webhook:${endpointId}:${version}`).digest("base64url");
}
