import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { brandStatusLabel } from "@/lib/labels";
import type { Brand, Client } from "@/lib/types";
import { Badge, Card, DemoTag, Empty, ErrorNote, PageHeader, WsTag } from "@/components/ui";
import { BrandForm } from "./brand-form";
import { decideBrand } from "./actions";

export const metadata = { title: "Brand Workspaces" };

export default async function BrandsPage() {
  const { supabase, scopeIds, workspaces, scopedWorkspace, demoMode } = await getAppContext();
  let bq = supabase.from("brands").select("*").in("workspace_id", scopeIds).order("name");
  let cq = supabase.from("clients").select("*").in("workspace_id", scopeIds).order("name");
  if (!demoMode) { bq = bq.eq("is_demo", false); cq = cq.eq("is_demo", false); }
  const [{ data, error }, { data: clientRows }] = await Promise.all([bq, cq]);
  const brands = (data ?? []) as Brand[];
  const pending = brands.filter((b) => b.status === "pending_confirmation");
  const shownWs = workspaces.filter((w) => scopeIds.includes(w.id));

  return (
    <>
      <PageHeader title="Brand Workspaces" subtitle="Each brand keeps its own identity, tone and history. Nothing is shared across brands." />
      {error && <ErrorNote>{error.message}</ErrorNote>}

      {pending.map((b) => (
        <div key={b.id} className="card mb-4 flex flex-col gap-3 border-warn/30 p-4 sm:flex-row sm:items-center">
          <div className="flex-1 text-sm">
            <p className="font-medium text-warn">{b.name} is waiting for your confirmation</p>
            <p className="text-fog-400">It stays inactive and is excluded from planning until you decide.</p>
          </div>
          <form action={decideBrand} className="flex gap-2">
            <input type="hidden" name="id" value={b.id} />
            <button name="decision" value="keep_inactive" className="btn-ghost">Keep inactive</button>
            <button name="decision" value="activate" className="btn-primary">Confirm &amp; activate</button>
          </form>
        </div>
      ))}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {shownWs.map((w) => {
            const list = brands.filter((b) => b.workspace_id === w.id);
            return (
              <Card key={w.id} title={<span className="flex items-center gap-2"><WsTag code={w.code} />{w.name}</span>}>
                {list.length === 0 ? <Empty>No brands in this workspace.</Empty> : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {list.map((b) => (
                      <Link key={b.id} href={`/brands/${b.id}`} className="flex items-center gap-3 rounded-lg border border-ink-800 p-3 hover:border-ink-600">
                        <div className="flex -space-x-1">
                          {(b.colors.length ? b.colors.slice(0, 3) : ["#2a2a34"]).map((c, i) => (
                            <span key={i} className="size-5 rounded-full border border-ink-950" style={{ background: c }} />
                          ))}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{b.name} {b.is_demo && <DemoTag />}</p>
                          {b.name_th && <p className="truncate text-xs text-fog-400">{b.name_th}</p>}
                        </div>
                        {b.status !== "active" && <Badge tone={b.status === "pending_confirmation" ? "warn" : "default"}>{brandStatusLabel[b.status]}</Badge>}
                      </Link>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
        <Card title="New brand">
          <BrandForm compact workspaces={workspaces} clients={(clientRows ?? []) as Client[]} defaultWs={scopedWorkspace?.id ?? workspaces[0]?.id} />
        </Card>
      </div>
    </>
  );
}

