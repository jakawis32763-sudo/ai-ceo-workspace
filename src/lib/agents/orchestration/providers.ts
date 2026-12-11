import { DEFAULT_MODELS } from "../../ai/models";

export type ProviderStatus = {
  key: "anthropic" | "openai"; label: string; connected: boolean; usable: boolean; note: string;
  models: { tier: "light" | "advanced"; model: string }[];
};

/** What the Agent Manager shows. Only providers whose spend goes through the budget guard are marked usable. */
export function providerStatuses(env: { anthropicKey: string | null; openaiKey: string | null },
  models: Record<"light" | "advanced", string> = DEFAULT_MODELS): ProviderStatus[] {
  return [
    {
      key: "anthropic", label: "Anthropic (Claude)", connected: !!env.anthropicKey, usable: !!env.anthropicKey,
      note: env.anthropicKey ? "Connected. Every call is checked against the AI budget and recorded in the usage ledger." : "Not connected. Add ANTHROPIC_API_KEY in the server environment.",
      models: [{ tier: "light", model: models.light }, { tier: "advanced", model: models.advanced }],
    },
    {
      key: "openai", label: "OpenAI", connected: !!env.openaiKey, usable: false,
      note: env.openaiKey ? "A key exists, but OpenAI calls are not routed through the budget guard, so agents do not use it." : "Not connected. Not used by agents in this version.",
      models: [],
    },
  ];
}
