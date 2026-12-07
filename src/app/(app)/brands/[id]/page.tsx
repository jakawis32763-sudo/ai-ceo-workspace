import Link from "next/link";
import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { brandStatusLabel, workStatusLabel } from "@/lib/labels";
import type { Brand, Client, Project } from "@/lib/types";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { BrandForm } from "../brand-form";

export default async function BrandDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, workspaces, wsById } = await getAppContext();
  const { data: brand } = await supabase.from("brands").select("*").eq("id", id).maybeSingle<Brand>();
  if (!brand) notFound();
  const [{ data: clients }, { data: projects }] = await Promise.all([
    supabase.from("clients").select("*").eq("workspace_id", brand.workspace_id).order("name"),
    supabase.from("projects").select("id,name,status,due_date").eq("brand_id", brand.id).order("created_at", { ascending: false }).limit(20),
  ]);
  const ws = wsById.get(brand.workspace_id);
  return (
    <>
      <PageHeader
        title={brand.name}
        subtitle={<>{ws?.code} · {ws?.name} {brand.name_th && <>· {brand.name_th}</>}</>}
        actions={<><Badge tone={brand.status === "active" ? "ok" : "warn"}>{brandStatusLabel[brand.status]}</Badge><Link href="/brands" className="btn-ghost">Back</Link></>}
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card title="Identity & guidelines">
          <BrandForm workspaces={workspaces.filter((w) => w.id === brand.workspace_id)} clients={(clients ?? []) as Client[]} brand={brand} />
        </Card>
        <div className="space-y-4">
          <Card title="Palette">
            {brand.colors.length === 0 ? <Empty>No colors recorded.</Empty> : (
              <div className="grid grid-cols-3 gap-2">
                {brand.colors.map((c) => (
                  <div key={c}><div className="h-12 rounded-lg border border-ink-700" style={{ background: c }} /><p className="mt-1 font-mono text-[11px] text-fog-400">{c}</p></div>
                ))}
              </div>
            )}
          </Card>
          <Card title="Project history">
            {(projects ?? []).length === 0 ? <Empty>No projects for this brand yet.</Empty> : (
              <ul className="space-y-2 text-sm">
                {(projects as Pick<Project, "id" | "name" | "status" | "due_date">[]).map((p) => (
                  <li key={p.id} className="flex justify-between gap-2"><span className="truncate">{p.name}</span><span className="text-xs text-fog-400">{workStatusLabel[p.status]}</span></li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Coming next for this brand">
            <ul className="list-disc space-y-1 pl-4 text-xs text-fog-400">
              <li>Logo & media assets (Phase 4 – File Manager)</li>
              <li>Social accounts (Phase 5)</li>
              <li>Approved / rejected work memory (Phase 3)</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
