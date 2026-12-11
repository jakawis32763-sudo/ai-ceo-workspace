import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { dateTime } from "@/lib/format";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";
import { createWorkflow } from "./actions";
import { statusTone } from "./status";

export const metadata = { title: "Workflows" };

export default async function WorkflowsPage() {
  const { supabase, scopeIds, wsById, workspaces, scopedWorkspace } = await getAppContext();
  const { data } = await supabase.from("workflows")
    .select("id,name,description,status,workspace_id,current_version_id,updated_at")
    .in("workspace_id", scopeIds).is("deleted_at", null).order("updated_at", { ascending: false }).limit(200);
  const rows = (data ?? []) as { id: string; name: string; status: string; workspace_id: string; current_version_id: string | null; updated_at: string }[];
  const ids = rows.map((r) => r.id);
  const last = new Map<string, { status: string; created_at: string }>();
  if (ids.length) {
    const { data: ex } = await supabase.from("workflow_executions").select("workflow_id,status,created_at").in("workflow_id", ids).order("created_at", { ascending: false }).limit(500);
    for (const e of ex ?? []) if (!last.has(e.workflow_id)) last.set(e.workflow_id, e);
  }
  const vIds = rows.map((r) => r.current_version_id).filter((x): x is string => !!x);
  const versionNo = new Map<string, number>();
  if (vIds.length) {
    const { data: vs } = await supabase.from("workflow_versions").select("id,version").in("id", vIds);
    for (const v of vs ?? []) versionNo.set(v.id, v.version);
  }
  const versionOf = (r: (typeof rows)[number]) => (r.current_version_id ? versionNo.get(r.current_version_id) : undefined);

  return (
    <>
      <PageHeader title="Workflows" subtitle="Build a flow visually, publish it as a numbered version, then run it. Every run is recorded." />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <section aria-label="Workflow list">
          {rows.length === 0 ? <Empty>No workflows yet. Create the first one on the right; it opens in the visual editor.</Empty> : (
            <ul className="space-y-2">
              {rows.map((r) => {
                const l = last.get(r.id);
                return (
                  <li key={r.id}>
                    <Link href={`/workflows/${r.id}`} className="card flex flex-wrap items-center gap-x-3 gap-y-1 p-4 transition hover:border-ink-600">
                      <WsTag code={wsById.get(r.workspace_id)?.code ?? "?"} name={wsById.get(r.workspace_id)?.name} />
                      <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                      <Badge tone={statusTone[r.status] ?? "default"}>{r.status}</Badge>
                      <Badge>{versionOf(r) ? `v${versionOf(r)}` : "no version"}</Badge>
                      <span className="w-full text-xs text-fog-400 sm:w-auto">
                        {l ? `Last run ${l.status} · ${dateTime(l.created_at)}` : "Never run"}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <Card title="New workflow">
          <ActionForm action={createWorkflow} className="space-y-3">
            <Field name="name" label="Name" required placeholder="e.g. Follow up urgent tasks" />
            <Field name="workspace" label="Workspace" required defaultValue={scopedWorkspace?.code ?? workspaces[0]?.code}
              options={workspaces.map((w) => ({ value: w.code, label: `${w.code} · ${w.name}` }))} />
            <SubmitButton pendingLabel="Creating…">Create and open editor</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
