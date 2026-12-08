import type { ApprovalKind } from "./registry";

/**
 * Autonomy levels (docs/03):
 * 1 answers commands · 2 analyses and recommends · 3 plans and delegates (drafts only)
 * 4 runs owner-approved workflows · 5 proactive monitoring (Phase 8, not built)
 */
export type Autonomy = 1 | 2 | 3 | 4 | 5;
export const AUTONOMY_LABELS: Record<Autonomy, string> = {
  1: "1 · Answers commands",
  2: "2 · Analyses & recommends",
  3: "3 · Plans & delegates (drafts)",
  4: "4 · Runs approved workflows",
  5: "5 · Proactive (Phase 8)",
};

export const canChat = (l: number) => l >= 1;
/** May be given a delegated task that produces analysis or a draft. */
export const canBeAssigned = (l: number) => l >= 2;
/** May break a request into tasks for other agents. */
export const canPlan = (l: number) => l >= 3;
/** May run a whole approved plan in sequence with one click. */
export const canRunPlan = (l: number) => l >= 4;

/** Action classes that ALWAYS need the owner, at every autonomy level. */
export const ALWAYS_APPROVE: ReadonlySet<ApprovalKind> = new Set<ApprovalKind>([
  "publish_post", "send_document", "payment", "delete_record", "tax_submission", "sensitive_data", "legal",
]);

export type Decision = "allow" | "require_approval" | "deny";

export function decide(level: number, kind: ApprovalKind, opts: { sensitiveEnabled?: boolean } = {}): Decision {
  if (kind === "sensitive_data" && !opts.sensitiveEnabled) return "deny";
  if (ALWAYS_APPROVE.has(kind)) return "require_approval";
  return level >= 4 ? "allow" : "require_approval";
}

export const clampAutonomy = (n: unknown): Autonomy => {
  const v = Math.round(Number(n));
  return (Number.isFinite(v) ? Math.min(5, Math.max(1, v)) : 2) as Autonomy;
};
