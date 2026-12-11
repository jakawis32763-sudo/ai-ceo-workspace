import { scheduleSchema } from "../schedule";
import { z } from "zod";
import { CONDITION_OPS } from "../expr";
import { TRIGGER_KINDS } from "../types";

const str = (n: number) => z.string().max(n);
const leaf = z.strictObject({ ref: str(200), op: z.enum(CONDITION_OPS), value: str(500) });
const cond = z.strictObject({ mode: z.enum(["all", "any"]), negate: z.boolean(), leaves: z.array(leaf).max(10) });
const id = z.string().regex(/^[a-z][a-z0-9]{0,19}$/);

const action = z.strictObject({
  id, type: z.literal("action"), key: str(60), action: str(60),
  params: z.record(str(60), str(2000)),
  when: cond.optional(),
  onFailure: z.enum(["fail", "continue"]),
  maxAttempts: z.number().int().min(1).max(10),
  backoff: z.enum(["fixed", "exponential"]),
  baseDelayMs: z.number().int().min(100).max(3_600_000),
  maxDelayMs: z.number().int().min(100).max(3_600_000),
  timeoutMs: z.number().int().min(100).max(300_000),
});

const branch = z.strictObject({
  id, type: z.literal("branch"), label: str(80), cond, then: z.array(action).max(25), else: z.array(action).max(25),
});

/** Untrusted editor documents (from the browser) are checked with this before they are stored or compiled. */
export const graphSchema = z.strictObject({
  version: z.literal(1),
  trigger: z.strictObject({
    kind: z.enum(TRIGGER_KINDS),
    filter: z.array(z.strictObject({ key: str(60), value: str(200) })).max(10),
    schedule: scheduleSchema.optional(),
  }),
  nodes: z.array(z.union([action, branch])).max(50),
}).superRefine((g, ctx) => {
  const ids = g.nodes.flatMap((n) => (n.type === "action" ? [n.id] : [n.id, ...n.then.map((x) => x.id), ...n.else.map((x) => x.id)]));
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "duplicate node id" });
  const steps = g.nodes.reduce((c, n) => c + (n.type === "action" ? 1 : n.then.length + n.else.length), 0);
  if (steps > 50) ctx.addIssue({ code: "custom", message: "too many steps (max 50)" });
});
