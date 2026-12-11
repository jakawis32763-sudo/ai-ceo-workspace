import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { BUSINESSES, businessKeyOf } from "@/lib/business/registry";
import { Badge, Card, PageHeader, WsTag } from "@/components/ui";

export const metadata = { title: "Businesses" };
const DONE = ["completed", "invoiced", "paid", "cancelled"];

export default async function Businesses() {
  const { supabase, workspaces, isOwner } = await getAppContext();
  const ids = workspaces.map((w) => w.id);
  const [{ data: projects }, { data: tasks }] = await Promise.all([
    supabase.from("projects").select("workspace_id,status").in("workspace_id", ids).eq("is_demo", false),
    supabase.from("tasks").select("workspace_id,status").in("workspace_id", ids).eq("is_demo", false),
  ]);
  const count = (rows: { workspace_id: string; status: string }[] | null, id: string) => (rows ?? []).filter((r) => r.workspace_id === id && !DONE.includes(r.status)).length;
  const ordered = [...workspaces].sort((a, b) => Number(!(businessKeyOf(a) && BUSINESSES[businessKeyOf(a)!].consolidate)) - Number(!(businessKeyOf(b) && BUSINESSES[businessKeyOf(b)!].consolidate)) || a.sort_order - b.sort_order);
  return (
    <>
      <PageHeader title="Businesses" subtitle="Each business is its own isolated workspace: its own members, data and settings."
        actions={<Link href="/reports" className="btn-ghost">Executive report</Link>} />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {ordered.map((w) => {
          const k = businessKeyOf(w); const def = k ? BUSINESSES[k] : null;
          return (
            <Card key={w.id} className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{def?.label ?? w.name}</p><p className="truncate text-xs text-fog-400">{def?.labelTh ?? w.name_th}</p></div>
                <WsTag code={w.code} />
              </div>
              <p className="text-xs text-fog-300">{def?.summary ?? "Workspace"}</p>
              <p className="text-xs text-fog-400">{count(projects, w.id)} open projects · {count(tasks, w.id)} open tasks</p>
              <div className="mt-auto flex items-center justify-between">
                {def?.consolidate ? <Badge tone="ok">In executive totals</Badge> : <Badge>Reported separately</Badge>}
                <Link href={`/businesses/${w.code}`} className="text-xs text-lav-300 hover:underline">{isOwner ? "Manage" : "Open"}</Link>
              </div>
            </Card>
          );
        })}
      </div>
      <p className="mt-4 text-xs text-fog-400">You only see businesses you have been given access to. Access is enforced by the database, not by this page.</p>
    </>
  );
}
