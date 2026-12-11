const SENSITIVE_KEY = /secret|token|password|passwd|authorization|api[-_]?key|signature|cookie|credential|service[-_]?role|private/i;
const SECRET_LIKE = /\b(sk-[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|sha256=[0-9a-f]{16,})/g;

/** Removes anything that looks like a credential from structured log fields. Applied to every log line. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (typeof value === "string") return value.replace(SECRET_LIKE, "[redacted]").slice(0, 500);
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 30)
      .map(([k, v]) => [k, SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1)]));
  }
  return value;
}
