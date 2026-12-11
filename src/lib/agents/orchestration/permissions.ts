import type { Workspace } from "../../types";
import { canBeAssigned, decide } from "../policy";
import type { AgentDef, ApprovalKind } from "../registry";
import type { EffectiveConfig } from "./config";

export type Denial = { code: "disabled" | "workspace_kind" | "workspace_not_allowed" | "autonomy" | "sensitive"; message: string };
export type Authorization =
  | { ok: false; denial: Denial }
  | { ok: true; needsApproval: boolean; approvalKind: ApprovalKind; reason: string };

/**
 * One place that answers "may this agent run here, and must a human look at the result?".
 * Order matters: a switched-off or out-of-scope agent never reaches the AI, whatever the caller asks.
 */
export function authorizeRun(a: {
  agent: AgentDef; config: EffectiveConfig; workspace: Pick<Workspace, "id" | "kind" | "sensitive_data_enabled">;
}): Authorization {
  const { agent, config, workspace } = a;
  const deny = (code: Denial["code"], message: string): Authorization => ({ ok: false, denial: { code, message } });
  if (!config.enabled) return deny("disabled", `${agent.name} is switched off.`);
  if (!agent.kinds.includes(workspace.kind)) return deny("workspace_kind", `${agent.name} cannot work in this kind of workspace.`);
  if (config.allowedWorkspaces && !config.allowedWorkspaces.includes(workspace.id)) {
    return deny("workspace_not_allowed", `${agent.name} has not been given access to this workspace.`);
  }
  if (!canBeAssigned(config.autonomy)) return deny("autonomy", `${agent.name} is at autonomy level ${config.autonomy} and cannot take tasks. Raise it to 2 or more.`);

  const kind: ApprovalKind = agent.approvalKinds[0] ?? "other";
  const verdict = decide(config.autonomy, kind, { sensitiveEnabled: !!workspace.sensitive_data_enabled });
  if (verdict === "deny") return deny("sensitive", "Sensitive-data work is not enabled for this workspace.");

  if (config.requireApproval) return { ok: true, needsApproval: true, approvalKind: kind, reason: "The owner requires approval for every output of this agent." };
  if (agent.approvalKinds.length > 0) return { ok: true, needsApproval: true, approvalKind: kind, reason: "This role's output always goes to the Approval Center." };
  if (verdict === "require_approval") return { ok: true, needsApproval: true, approvalKind: kind, reason: `Autonomy level ${config.autonomy} produces drafts; level 4 is needed to skip approval.` };
  return { ok: true, needsApproval: false, approvalKind: kind, reason: "Allowed without approval at this autonomy level." };
}
