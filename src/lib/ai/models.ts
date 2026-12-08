// Model routing. Identifiers come from the server environment so the owner can change them without code.
import type { Tier } from "./budget";

export const DEFAULT_MODELS: Record<Tier, string> = { light: "claude-haiku-5-5", advanced: "claude-sonnet-5-5" };

export function modelFor(tier: Tier, env: Record<string, string | undefined> = process.env): string {
  const v = tier === "advanced" ? env.ANTHROPIC_MODEL_SONNET : env.ANTHROPIC_MODEL_HAIKU;
  return v && v.trim() ? v.trim() : DEFAULT_MODELS[tier];
}

/** Haiku unless the agent is flagged advanced (strategy, important financial analysis). AI_DEFAULT_MODEL=sonnet makes everything advanced. */
export function tierFor(agent: { advanced?: boolean }, env: Record<string, string | undefined> = process.env): Tier {
  if (agent.advanced) return "advanced";
  return (env.AI_DEFAULT_MODEL ?? "haiku").toLowerCase().includes("sonnet") ? "advanced" : "light";
}
