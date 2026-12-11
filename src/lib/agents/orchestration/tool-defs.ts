import type { AgentDef } from "../registry";

/** Scoped, READ-ONLY data tools. An agent only ever sees what its configuration lists here, for ONE workspace. */
export type ToolDef = { key: string; label: string; description: string };

export const TOOL_DEFS: ToolDef[] = [
  { key: "workspace.tasks", label: "Open tasks", description: "Titles, status, priority and due dates of open tasks in this workspace (max 25)." },
  { key: "workspace.projects", label: "Open projects", description: "Names, status and due dates of open projects in this workspace (max 25)." },
  { key: "workspace.approvals", label: "Pending approvals", description: "Titles and kinds of requests waiting for the owner in this workspace." },
  { key: "workspace.memory", label: "Approved memory", description: "Owner-approved preferences and rules for this workspace." },
  { key: "workspace.brand", label: "Brand guidelines", description: "Tone, audience and strategy of the brand chosen for the run." },
];
export const TOOL_KEYS = TOOL_DEFS.map((t) => t.key);
export const isToolKey = (k: string) => TOOL_KEYS.includes(k);

/** What a role may read unless the owner changes it. Money tables are deliberately not available as tools. */
export function defaultToolsFor(agent: Pick<AgentDef, "group">): string[] {
  switch (agent.group) {
    case "management": return ["workspace.tasks", "workspace.projects", "workspace.approvals", "workspace.memory", "workspace.brand"];
    case "creative": case "social": return ["workspace.brand", "workspace.memory", "workspace.tasks"];
    case "studio3d": return ["workspace.projects", "workspace.tasks", "workspace.memory"];
    case "finance": return ["workspace.tasks", "workspace.projects", "workspace.memory"];
    default: return ["workspace.tasks", "workspace.memory"];
  }
}
