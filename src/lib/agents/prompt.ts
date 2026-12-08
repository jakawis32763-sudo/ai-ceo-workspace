import { z } from "zod";
import type { Brand, Workspace } from "../types";
import { AGENTS, ORCHESTRATOR_KEY, getAgent, type AgentDef, type ApprovalKind } from "./registry";

/** Rules every agent receives, whatever its role. */
export const SHARED_RULES = [
  "You work for one business owner in Thailand. Reply in Thai unless the owner writes in English or asks otherwise.",
  "Use ONLY the facts in this conversation and the context below. If something is missing, say what is missing and ask; never invent it.",
  "Never invent financial figures, tax IDs, addresses, phone numbers, bank details, prices, contact details or legal claims.",
  "You only DRAFT and RECOMMEND. Never say you have posted, sent, paid, filed, booked or deleted anything — you cannot. The owner does that after approving.",
  "Stay inside the current workspace. Never mix personal money with company money, and never use another workspace's information.",
  "Do not give final tax or legal advice. Help organise information and recommend confirming with an accountant or lawyer.",
  "Do not ask for or repeat citizens' ID numbers or other sensitive personal records.",
  "Keep answers practical and concise; prefer ideas that can be done with a phone and little equipment.",
].map((r) => `- ${r}`).join("\n");

export interface MemoryLine { category: string; content: string }

export function brandContext(b: Pick<Brand, "name" | "name_th" | "description" | "colors" | "fonts" | "tone_of_voice" | "target_audience" | "content_strategy" | "preferences">): string {
  const rows: [string, string | null | undefined][] = [
    ["Brand", [b.name, b.name_th].filter(Boolean).join(" / ")],
    ["Description", b.description], ["Tone of voice", b.tone_of_voice], ["Target audience", b.target_audience],
    ["Content strategy", b.content_strategy], ["Preferences", b.preferences],
    ["Colours", b.colors?.length ? b.colors.join(", ") : null], ["Fonts", b.fonts?.length ? b.fonts.join(", ") : null],
  ];
  return rows.filter(([, v]) => v && String(v).trim()).map(([k, v]) => `${k}: ${v}`).join("\n");
}

export function buildSystemPrompt(a: {
  agent: AgentDef;
  workspace: Pick<Workspace, "code" | "name" | "kind">;
  brand?: Parameters<typeof brandContext>[0] | null;
  memories?: MemoryLine[];
  today: string;
}): string {
  const parts = [
    `You are "${a.agent.name}" (${a.agent.nameTh}) in the owner's AI CEO Workspace.`,
    `Role: ${a.agent.role}`,
    a.agent.instructions,
    `\nRules (always apply):\n${SHARED_RULES}`,
    `\nContext:\nToday: ${a.today} (Asia/Bangkok)\nWorkspace: ${a.workspace.code} · ${a.workspace.name} (${a.workspace.kind})`,
    "Business details such as tax ID, address and bank accounts are NOT included here; ask the owner if you need them.",
  ];
  if (a.brand) parts.push(`\nBrand identity:\n${brandContext(a.brand)}`);
  const mem = (a.memories ?? []).slice(0, 40);
  if (mem.length) parts.push(`\nOwner-approved memory (follow these):\n${mem.map((m) => `- [${m.category}] ${m.content}`).join("\n")}`);
  return parts.join("\n");
}

// ---------------------------------------------------------------- orchestrator plans

export const MAX_PLAN_TASKS = 8;

export function buildPlannerPrompt(roster: AgentDef[], base: string): string {
  const list = roster.filter((r) => r.key !== ORCHESTRATOR_KEY)
    .map((r) => `- ${r.key}: ${r.role}`).join("\n");
  return `${base}

Break the owner's request into at most ${MAX_PLAN_TASKS} small, ordered tasks. Assign each task to ONE of these agents (use the exact key):
${list}

Reply with ONLY valid JSON, no prose, in this shape:
{"summary":"one sentence","tasks":[{"agent_key":"...","title":"short title","instruction":"what exactly to produce, with the facts the agent needs"}]}
Tasks run in the order listed; later tasks can use earlier results. Do not include money amounts or contact details the owner did not give.`;
}

const planSchema = z.object({
  summary: z.string().max(500).optional(),
  tasks: z.array(z.object({
    agent_key: z.string(),
    title: z.string().trim().min(1).max(200),
    instruction: z.string().trim().min(1).max(4000),
  })),
});

export type PlannedTask = { agent_key: string; title: string; instruction: string; approval_kind: ApprovalKind | null };
export type ParsedPlan = { summary: string; tasks: PlannedTask[]; dropped: number };

/** Extracts the first JSON object from a model reply (tolerates code fences / prose). */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

/**
 * Validates a model-proposed plan: unknown agents, the orchestrator itself and agents not
 * allowed in this workspace are dropped; the approval class comes from the registry, never
 * from the model.
 */
export function parsePlan(text: string, allowedKeys: ReadonlySet<string>): ParsedPlan | null {
  const raw = extractJson(text);
  const res = planSchema.safeParse(raw);
  if (!res.success) return null;
  const tasks: PlannedTask[] = [];
  let dropped = 0;
  for (const t of res.data.tasks) {
    const agent = getAgent(t.agent_key);
    if (!agent || t.agent_key === ORCHESTRATOR_KEY || !allowedKeys.has(t.agent_key) || tasks.length >= MAX_PLAN_TASKS) { dropped++; continue; }
    tasks.push({ agent_key: t.agent_key, title: t.title, instruction: t.instruction, approval_kind: agent.approvalKinds[0] ?? null });
  }
  return tasks.length ? { summary: res.data.summary ?? "", tasks, dropped } : null;
}

/** Instruction for one task, with the results of earlier tasks in the same plan. */
export function buildTaskMessage(task: { title: string; instruction: string }, earlier: { title: string; agent_key: string; result: string | null }[]): string {
  const prior = earlier.filter((e) => e.result)
    .map((e) => `### ${e.title} (${getAgent(e.agent_key)?.name ?? e.agent_key})\n${e.result!.slice(0, 2500)}`).join("\n\n");
  return `Task: ${task.title}\n\n${task.instruction}${prior ? `\n\nResults of earlier tasks in this plan (use them):\n${prior}` : ""}`;
}

export const AGENT_COUNT = AGENTS.length;
