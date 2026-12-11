export const statusTone: Record<string, "default" | "lav" | "ok" | "warn" | "bad"> = {
  draft: "default", active: "ok", disabled: "warn",
  queued: "default", running: "lav", waiting_approval: "warn", completed: "ok", failed: "bad", cancelled: "warn",
  succeeded: "ok", retry_wait: "warn", skipped: "default",
};
