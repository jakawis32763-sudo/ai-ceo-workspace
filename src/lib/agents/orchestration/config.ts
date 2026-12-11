import { clampAutonomy, type Autonomy } from "../policy";
import type { AgentDef } from "../registry";
import { TOOL_KEYS, defaultToolsFor } from "./tool-defs";

export const DEFAULT_MAX_OUTPUT_TOKENS = 1800;

/** What the database stores per org and agent (all optional: absent = the role's defaults). */
export type AgentSettingsRow = {
  enabled?: boolean | null; autonomy?: number | null; instructions_extra?: string | null; model_tier?: string | null;
  tools?: string[] | null; allowed_workspaces?: string[] | null; max_runs_per_day?: number | null;
  max_output_tokens?: number | null; require_approval?: boolean | null;
};

export type EffectiveConfig = {
  enabled: boolean; autonomy: Autonomy; tier: "light" | "advanced" | null;     // null = system default for the role
  extraInstructions: string; tools: string[]; allowedWorkspaces: string[] | null;
  maxRunsPerDay: number | null; maxOutputTokens: number; requireApproval: boolean;
};

export function effectiveConfig(agent: AgentDef, row?: AgentSettingsRow | null): EffectiveConfig {
  const tools = (row?.tools ?? defaultToolsFor(agent)).filter((t) => TOOL_KEYS.includes(t));     // unknown tool names are ignored, never granted
  const tier = row?.model_tier === "light" || row?.model_tier === "advanced" ? row.model_tier : null;
  const int = (v: number | null | undefined, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null);
  return {
    enabled: row?.enabled ?? true,
    autonomy: clampAutonomy(row?.autonomy ?? agent.defaultAutonomy),
    tier,
    extraInstructions: (row?.instructions_extra ?? "").trim().slice(0, 1500),
    tools: [...new Set(tools)],
    allowedWorkspaces: row?.allowed_workspaces ?? null,
    maxRunsPerDay: int(row?.max_runs_per_day, 1, 500),
    maxOutputTokens: int(row?.max_output_tokens, 200, 4000) ?? DEFAULT_MAX_OUTPUT_TOKENS,
    requireApproval: row?.require_approval ?? false,
  };
}
