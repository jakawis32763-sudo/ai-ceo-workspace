export type Role = "owner" | "admin" | "editor" | "viewer";
export const ROLES: Role[] = ["owner", "admin", "editor", "viewer"];

export type Capability = "view" | "edit_work" | "run_agents" | "decide_approvals" | "edit_settings" | "manage_members" | "grant_admin" | "delete_records";
export const CAPABILITIES: { key: Capability; label: string; note?: string }[] = [
  { key: "view", label: "See this business's data" },
  { key: "edit_work", label: "Create and edit projects, tasks, clients, finance entries" },
  { key: "run_agents", label: "Run AI agents and workflows" },
  { key: "decide_approvals", label: "Approve or reject agent output", note: "Organisation owner and admins" },
  { key: "edit_settings", label: "Change business settings and profile" },
  { key: "manage_members", label: "Add or remove editors and viewers" },
  { key: "grant_admin", label: "Grant admin access", note: "Organisation owner and admins only" },
  { key: "delete_records", label: "Permanently delete records" },
];

/**
 * Mirrors the database: can_read_ws / can_write_ws / can_admin_ws, the workspace_members policies and the approval policy.
 * The database is the real enforcement; this table is for the UI and is checked against the SQL rules in tests.
 */
const MATRIX: Record<Role, Capability[]> = {
  viewer: ["view"],
  editor: ["view", "edit_work", "run_agents"],
  admin: ["view", "edit_work", "run_agents", "decide_approvals", "edit_settings", "manage_members", "delete_records"],
  owner: ["view", "edit_work", "run_agents", "decide_approvals", "edit_settings", "manage_members", "grant_admin", "delete_records"],
};
export const roleCan = (role: Role | null | undefined, cap: Capability): boolean => !!role && MATRIX[role].includes(cap);

/** A workspace-level admin is limited to editor/viewer; org owner/admin may grant every non-owner role. */
export function grantableRoles(actor: { orgRole: Role | null; wsRole: Role | null }): Role[] {
  if (actor.orgRole === "owner" || actor.orgRole === "admin") return ["admin", "editor", "viewer"];
  if (actor.wsRole === "admin") return ["editor", "viewer"];
  return [];
}
