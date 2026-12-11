import Link from "next/link";
import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { BUSINESSES, businessKeyOf, readProfile } from "@/lib/business/registry";
import { CAPABILITIES, ROLES, grantableRoles, roleCan, type Role } from "@/lib/business/permissions";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, PageHeader, WsTag } from "@/components/ui";
import { addMember, changeMemberRole, removeMember, saveBusinessProfile } from "../actions";

type Member = { user_id: string; email: string; display_name: string | null; role: Role; via: string };

export default async function BusinessPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { supabase, user, org, workspaces, isOwner } = await getAppContext();
  const ws = workspaces.find((w) => w.code === code);
  if (!ws) notFound();
  const key = businessKeyOf(ws); const def = key ? BUSINESSES[key] : null;
  const profile = readProfile(ws);

  // Admin-only list: the function refuses everyone else, which is also how we learn whether this person is an admin here.
  const { data: memberRows, error: memberErr } = await supabase.rpc("list_workspace_members", { p_ws: ws.id });
  const isAdmin = !memberErr;
  const members = (memberRows ?? []) as Member[];
  let wsRole: Role | null = null;
  if (isOwner) wsRole = "owner";
  else if (isAdmin) wsRole = members.find((m) => m.user_id === user.id)?.role ?? "admin";
  else { const { data } = await supabase.from("workspace_members").select("role").eq("workspace_id", ws.id).eq("user_id", user.id).maybeSingle(); wsRole = (data?.role as Role | undefined) ?? null; }
  const orgRole: Role | null = isOwner ? "owner" : null;
  const grant = grantableRoles({ orgRole: orgRole ?? (members.some((m) => m.user_id === user.id && m.via === "organisation" && m.role === "admin") ? "admin" : null), wsRole });
  const canEdit = roleCan(wsRole, "edit_settings");
  const [{ count: projects }, { count: tasks }] = await Promise.all([
    supabase.from("projects").select("id", { count: "exact", head: true }).eq("workspace_id", ws.id).not("status", "in", "(completed,invoiced,paid,cancelled)"),
    supabase.from("tasks").select("id", { count: "exact", head: true }).eq("workspace_id", ws.id).not("status", "in", "(completed,invoiced,paid,cancelled)"),
  ]);
  void org;

  return (
    <>
      <PageHeader title={def?.label ?? ws.name} subtitle={`${def?.labelTh ?? ws.name_th ?? ""} · your role: ${wsRole ?? "—"}`}
        actions={<><WsTag code={ws.code} /><Link href="/businesses" className="btn-ghost">All businesses</Link></>} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Business profile">
          {!def ? <p className="text-sm text-fog-400">This workspace has no business profile.</p> : (
            <ActionForm action={saveBusinessProfile} className="grid gap-3">
              <input type="hidden" name="workspace_id" value={ws.id} />
              {def.note && <p className="rounded border border-warn/30 bg-warn/5 px-3 py-2 text-xs text-warn">{def.note}</p>}
              {def.fields.map((f) => {
                const v = profile[f.name];
                const dv = Array.isArray(v) ? v.join("\n") : v === undefined || v === null ? "" : String(v);
                return <Field key={f.name} name={f.name} label={f.label} hint={f.hint} defaultValue={dv}
                  type={f.kind === "int" || f.kind === "money" ? "number" : "text"} step={f.kind === "money" ? "0.01" : undefined}
                  textarea={f.kind === "list" || f.kind === "textarea"} rows={f.kind === "list" ? 4 : 3} />;
              })}
              {canEdit ? <div><SubmitButton>Save profile</SubmitButton></div> : <p className="text-xs text-fog-400">Only a workspace admin can change this profile.</p>}
            </ActionForm>
          )}
          <p className="mt-3 text-xs text-fog-400">{projects ?? 0} open projects · {tasks ?? 0} open tasks · <Link href="/projects" className="text-lav-300 hover:underline">Open Projects</Link> (use the workspace switcher for {ws.code})</p>
        </Card>

        <Card title="Members and access">
          {!isAdmin ? <p className="text-sm text-fog-400">Only workspace admins can see and manage members.</p> : (
            <div className="space-y-3">
              <ul className="divide-y divide-ink-800 text-sm">
                {members.map((m) => (
                  <li key={`${m.via}-${m.user_id}`} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1"><p className="truncate">{m.display_name ?? m.email}</p><p className="truncate text-xs text-fog-400">{m.email} · {m.via}</p></div>
                    {m.via === "organisation" ? <Badge tone="lav">{m.role}</Badge> : (
                      <>
                        <ActionForm action={changeMemberRole} className="flex items-center gap-1">
                          <input type="hidden" name="workspace_id" value={ws.id} /><input type="hidden" name="user_id" value={m.user_id} />
                          <Field name="role" label="" defaultValue={m.role} options={(["admin", "editor", "viewer"] as Role[]).filter((r) => grant.includes(r) || r === m.role).map((r) => ({ value: r, label: r }))} />
                          <SubmitButton variant="ghost">Set</SubmitButton>
                        </ActionForm>
                        <ActionForm action={removeMember}>
                          <input type="hidden" name="workspace_id" value={ws.id} /><input type="hidden" name="user_id" value={m.user_id} />
                          <SubmitButton variant="danger" confirm="Remove this person from the business?">Remove</SubmitButton>
                        </ActionForm>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {grant.length > 0 && (
                <ActionForm action={addMember} resetOnSuccess className="grid gap-2 sm:grid-cols-[1fr_140px_auto] sm:items-end">
                  <input type="hidden" name="workspace_id" value={ws.id} />
                  <Field name="email" label="Add by e-mail" type="email" required hint="They need an account first." />
                  <Field name="role" label="Role" defaultValue="viewer" options={grant.map((r) => ({ value: r, label: r }))} />
                  <SubmitButton>Add</SubmitButton>
                </ActionForm>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card title="What each role can do" className="mt-4">
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs">
          <thead className="text-fog-400"><tr><th className="py-1 pr-3">Capability</th>{ROLES.map((r) => <th key={r} className="px-2 py-1 capitalize">{r}</th>)}</tr></thead>
          <tbody>{CAPABILITIES.map((c) => (
            <tr key={c.key} className="border-t border-ink-800"><td className="py-1.5 pr-3 text-fog-300">{c.label}{c.note && <span className="block text-fog-400">{c.note}</span>}</td>
              {ROLES.map((r) => <td key={r} className="px-2 py-1.5">{roleCan(r, c.key) ? <span className="text-ok">✓</span> : <span className="text-fog-400">—</span>}</td>)}</tr>))}</tbody>
        </table></div>
        <p className="mt-2 text-xs text-fog-400">Organisation owner and admins have access to every business. Editors and viewers see only the businesses they are added to.</p>
      </Card>
    </>
  );
}
