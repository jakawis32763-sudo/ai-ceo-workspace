import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { BRAND_STATUSES, brandStatusLabel } from "@/lib/labels";
import type { Brand, Client, Workspace } from "@/lib/types";
import { saveBrand } from "./actions";

export function BrandForm({ workspaces, clients, brand, defaultWs, compact }: {
  workspaces: Workspace[]; clients: Client[]; brand?: Brand; defaultWs?: string; compact?: boolean;
}) {
  const clientOpts = [{ value: "", label: "— No client (own brand) —" },
    ...clients.map((c) => ({ value: c.id, label: `${workspaces.find((w) => w.id === c.workspace_id)?.code} · ${c.name}` }))];
  return (
    <ActionForm action={saveBrand} resetOnSuccess={!brand} className="grid gap-3 sm:grid-cols-2">
      {brand && <input type="hidden" name="$id" value={brand.id} />}
      <Field name="workspace_id" label="Workspace" required defaultValue={brand?.workspace_id ?? defaultWs}
        options={workspaces.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
      <Field name="client_id" label="Client" defaultValue={brand?.client_id ?? ""} options={clientOpts}
        hint="Must be a client in the same workspace" />
      <Field name="name" label="Brand name" required defaultValue={brand?.name} />
      <Field name="name_th" label="ชื่อภาษาไทย" defaultValue={brand?.name_th} />
      <Field name="status" label="Status" defaultValue={brand?.status ?? "active"}
        options={BRAND_STATUSES.map((s) => ({ value: s, label: brandStatusLabel[s] }))} />
      <Field name="colors" label="Brand colors" defaultValue={brand?.colors?.join(", ")} placeholder="#B9A6E8, #2A2A33" hint="Hex codes, comma separated" />
      {!compact && <>
        <Field name="fonts" label="Fonts" defaultValue={brand?.fonts?.join(", ")} placeholder="Mitr, Sriracha" className="sm:col-span-2" />
        <Field name="description" label="Description" textarea defaultValue={brand?.description} className="sm:col-span-2" />
        <Field name="tone_of_voice" label="Tone of voice" textarea defaultValue={brand?.tone_of_voice} />
        <Field name="target_audience" label="Target audience" textarea defaultValue={brand?.target_audience} />
        <Field name="content_strategy" label="Content strategy" textarea rows={5} defaultValue={brand?.content_strategy} className="sm:col-span-2" />
        <Field name="preferences" label="Customer preferences / do & don't" textarea rows={4} defaultValue={brand?.preferences} className="sm:col-span-2" />
        <Field name="notes" label="Internal notes" textarea defaultValue={brand?.notes} className="sm:col-span-2" />
      </>}
      <div className="sm:col-span-2"><SubmitButton>{brand ? "Save brand" : "Create brand"}</SubmitButton></div>
    </ActionForm>
  );
}
