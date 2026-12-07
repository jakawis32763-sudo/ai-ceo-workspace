import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { clientStatusLabel } from "@/lib/labels";
import type { Client } from "@/lib/types";
import { Badge, Card, DemoTag, Empty, ErrorNote, PageHeader, WsTag } from "@/components/ui";
import { ClientForm } from "./client-form";

export const metadata = { title: "My Clients" };

export default async function ClientsPage() {
  const { supabase, scopeIds, workspaces, scopedWorkspace, wsById, demoMode } = await getAppContext();
  let q = supabase.from("clients").select("*").in("workspace_id", scopeIds).order("status").order("name");
  if (!demoMode) q = q.eq("is_demo", false);
  const { data, error } = await q;
  const clients = (data ?? []) as Client[];
  const [{ data: brandRows }, { data: projRows }] = await Promise.all([
    supabase.from("brands").select("client_id").in("workspace_id", scopeIds).not("client_id", "is", null),
    supabase.from("projects").select("client_id").in("workspace_id", scopeIds).not("client_id", "is", null),
  ]);
  const count = (rows: { client_id: string }[] | null, id: string) => (rows ?? []).filter((r) => r.client_id === id).length;

  return (
    <>
      <PageHeader title="My Clients" subtitle="Clients live inside one workspace, so personal and company records never mix." />
      {error && <ErrorNote>{error.message}</ErrorNote>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card title={`${clients.length} client${clients.length === 1 ? "" : "s"}`}>
          {clients.length === 0 ? <Empty>No clients yet. Add your first client with the form.</Empty> : (
            <ul className="divide-y divide-ink-800">
              {clients.map((c) => (
                <li key={c.id}>
                  <Link href={`/clients/${c.id}`} className="flex items-center gap-3 py-3 hover:bg-ink-850/50">
                    <WsTag code={wsById.get(c.workspace_id)?.code ?? "?"} name={wsById.get(c.workspace_id)?.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{c.name} {c.is_demo && <DemoTag />}</p>
                      <p className="truncate text-xs text-fog-400">
                        {[c.contact_name, c.phone, c.line_id && `LINE ${c.line_id}`].filter(Boolean).join(" · ") || "No contact details"}
                      </p>
                    </div>
                    <span className="hidden text-xs text-fog-400 sm:inline">{count(brandRows as never, c.id)} brands · {count(projRows as never, c.id)} projects</span>
                    <Badge tone={c.status === "active" ? "ok" : c.status === "lead" ? "lav" : "default"}>{clientStatusLabel[c.status]}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Add client">
          <ClientForm workspaces={workspaces} defaultWs={scopedWorkspace?.id ?? workspaces[0]?.id} />
        </Card>
      </div>
    </>
  );
}
