import type { WorkflowDefinition } from "../schema";

/** Stable text form (sorted keys), so equal definitions compare equal whatever key order a database returns. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

export type StepDiff = { key: string; kind: "added" | "removed" | "changed" | "moved"; fields?: string[] };

export function diffDefinitions(from: WorkflowDefinition | null, to: WorkflowDefinition): StepDiff[] {
  const a = new Map((from?.steps ?? []).map((s, i) => [s.key, { s, i }]));
  const b = new Map(to.steps.map((s, i) => [s.key, { s, i }]));
  const out: StepDiff[] = [];
  for (const [k, { s, i }] of b) {
    const old = a.get(k);
    if (!old) { out.push({ key: k, kind: "added" }); continue; }
    const fields = Object.keys({ ...old.s, ...s }).filter((f) => canonical((old.s as Record<string, unknown>)[f]) !== canonical((s as Record<string, unknown>)[f]));
    if (fields.length) out.push({ key: k, kind: "changed", fields });
    else if (old.i !== i) out.push({ key: k, kind: "moved" });
  }
  for (const k of a.keys()) if (!b.has(k)) out.push({ key: k, kind: "removed" });
  return out;
}
