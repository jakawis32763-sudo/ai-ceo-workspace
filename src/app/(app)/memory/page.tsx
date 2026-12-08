import { getAppContext } from "@/lib/context";
import { MEMORY_CATEGORIES, memoryCategoryLabel, memoryStatusLabel } from "@/lib/labels";
import { shortDate } from "@/lib/format";
import type { Brand, Memory } from "@/lib/types";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";
import { deleteMemory, saveMemory, setMemoryStatus } from "./actions";

export const metadata = { title: "Knowledge & Memory" };

const sourceLabel: Record<string, string> = {
  owner_statement: "You said", approval: "From an approval", rejection: "From a rejection", agent_inference: "Agent guess", import: "Imported",
};

export default async function MemoryPage() {
  const { supabase, scopeIds, workspaces, scopedWorkspace, wsById, isOwner } = await getAppContext();
  const [{ data }, { data: brandRows }] = await Promise.all([
    supabase.from("memories").select("*").in("workspace_id", scopeIds).order("created_at", { ascending: false }).limit(300),
    supabase.from("brands").select("id,workspace_id,name").in("workspace_id", scopeIds).neq("status", "archived").order("name"),
  ]);
  const memories = (data ?? []) as Memory[];
  const brands = (brandRows ?? []) as Pick<Brand, "id" | "workspace_id" | "name">[];
  const brandName = new Map(brands.map((b) => [b.id, b.name]));
  const wsCode = new Map(workspaces.map((w) => [w.id, w.code]));
  const proposed = memories.filter((m) => m.status === "proposed");
  const rest = memories.filter((m) => m.status !== "proposed");

  return (
    <>
      <PageHeader title="Knowledge & Memory" subtitle="What the agents remember — only what you approved. Edit or delete anything at any time." />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {proposed.length > 0 && (
            <Card title={`Waiting for your review (${proposed.length})`}>
              <ul className="space-y-3">
                {proposed.map((m) => (
                  <li key={m.id} className="rounded-lg border border-warn/30 p-3">
                    <p className="text-sm">{m.content}</p>
                    <p className="mt-1 text-xs text-fog-400">{memoryCategoryLabel[m.category]} · {sourceLabel[m.source] ?? m.source} · confidence {Math.round(m.confidence * 100)}%</p>
                    <div className="mt-2 flex gap-2">
                      <ActionForm action={setMemoryStatus}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="status" value="approved" /><SubmitButton>Approve</SubmitButton></ActionForm>
                      <ActionForm action={setMemoryStatus}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="status" value="rejected" /><SubmitButton variant="ghost">Reject</SubmitButton></ActionForm>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title={`Memory (${rest.length})`}>
            {rest.length === 0 ? <Empty>Nothing saved yet. Add a preference or rule with the form — agents use only approved entries.</Empty> : (
              <ul className="divide-y divide-ink-800">
                {rest.map((m) => (
                  <li key={m.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <WsTag code={wsCode.get(m.workspace_id) ?? "?"} name={wsById.get(m.workspace_id)?.name} />
                      {m.brand_id && <Badge tone="lav">{brandName.get(m.brand_id) ?? "brand"}</Badge>}
                      <Badge>{memoryCategoryLabel[m.category]}</Badge>
                      <Badge tone={m.status === "approved" ? "ok" : "default"}>{memoryStatusLabel[m.status]}</Badge>
                      <span className="text-xs text-fog-400">{sourceLabel[m.source] ?? m.source} · {shortDate(m.created_at.slice(0, 10))}</span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm">{m.content}</p>
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer text-fog-400 hover:text-fog-300">Edit / manage</summary>
                      <ActionForm action={saveMemory} className="mt-2 grid gap-2">
                        <input type="hidden" name="$id" value={m.id} />
                        <input type="hidden" name="workspace_id" value={m.workspace_id} />
                        <input type="hidden" name="brand_id" value={m.brand_id ?? ""} />
                        <Field name="category" label="Category" defaultValue={m.category} options={MEMORY_CATEGORIES.map((c) => ({ value: c, label: memoryCategoryLabel[c] }))} />
                        <Field name="content" label="Content" textarea rows={3} defaultValue={m.content} />
                        <div><SubmitButton variant="ghost">Save changes</SubmitButton></div>
                      </ActionForm>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {m.status === "approved" && (
                          <ActionForm action={setMemoryStatus}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="status" value="retired" /><SubmitButton variant="ghost">Retire (agents stop using it)</SubmitButton></ActionForm>
                        )}
                        {m.status !== "approved" && (
                          <ActionForm action={setMemoryStatus}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="status" value="approved" /><SubmitButton variant="ghost">Approve</SubmitButton></ActionForm>
                        )}
                        {isOwner && <ActionForm action={deleteMemory}><input type="hidden" name="id" value={m.id} /><SubmitButton variant="danger" confirm="Delete this memory permanently?">Delete</SubmitButton></ActionForm>}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card title="Add a preference or rule">
          <ActionForm action={saveMemory} resetOnSuccess className="grid gap-3">
            <Field name="workspace_id" label="Workspace" required defaultValue={scopedWorkspace?.id ?? workspaces[0]?.id}
              options={workspaces.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
            <Field name="brand_id" label="Brand (optional)" defaultValue="" hint="Leave empty for the whole workspace. A brand's memory is never used for another brand."
              options={[{ value: "", label: "— whole workspace —" }, ...brands.map((b) => ({ value: b.id, label: `${wsCode.get(b.workspace_id)} · ${b.name}` }))]} />
            <Field name="category" label="Category" defaultValue="owner_preference" options={MEMORY_CATEGORIES.map((c) => ({ value: c, label: memoryCategoryLabel[c] }))} />
            <Field name="content" label="What should the agents remember?" textarea rows={4} required placeholder="e.g. Captions should be short, friendly, and end with a booking call to action." />
            <div><SubmitButton>Save</SubmitButton></div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
