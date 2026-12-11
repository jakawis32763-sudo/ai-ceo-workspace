export type RetryPolicy = {
  maxAttempts: number;
  backoff: "fixed" | "exponential";
  baseDelayMs: number;
  maxDelayMs: number;
};

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 1, backoff: "exponential", baseDelayMs: 1000, maxDelayMs: 300_000 };

/** Delay before attempt number `attempt + 1`, given that `attempt` just failed. Jitter is +-20%. */
export function nextDelayMs(policy: RetryPolicy, attempt: number, rand: () => number = Math.random): number {
  const raw = policy.backoff === "fixed" ? policy.baseDelayMs : policy.baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const capped = Math.min(raw, policy.maxDelayMs);
  const jitter = 0.8 + 0.4 * Math.min(1, Math.max(0, rand()));
  return Math.min(policy.maxDelayMs, Math.round(capped * jitter));
}

export function canRetry(policy: RetryPolicy, attempt: number): boolean {
  return attempt < policy.maxAttempts;
}
