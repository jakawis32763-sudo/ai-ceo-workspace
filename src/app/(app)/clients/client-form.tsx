import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { CLIENT_STATUSES, clientStatusLabel } from "@/lib/labels";
import type { Client, Workspace } from "@/lib/types";
import { saveClient } from "./actions";

export function ClientForm({ workspaces, client, defaultWs }: { workspaces: Workspace[]; client?: Client; defaultWs?: string }) {
  return (
    <ActionForm action={saveClient} resetOnSuccess={!client} className="grid gap-3 sm:grid-cols-2">
      {client && <input type="hidden" name="$id" value={client.id} />}
      <Field name="workspace_id" label="Workspace" required defaultValue={client?.workspace_id ?? defaultWs}
        options={workspaces.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
      <Field name="status" label="Status" defaultValue={client?.status ?? "active"}
        options={CLIENT_STATUSES.map((s) => ({ value: s, label: clientStatusLabel[s] }))} />
      <Field name="name" label="Client name" required defaultValue={client?.name} placeholder="เช่น Fairy Nail and Spa" />
      <Field name="name_en" label="Name (English)" defaultValue={client?.name_en} />
      <Field name="contact_name" label="Contact person" defaultValue={client?.contact_name} />
      <Field name="phone" label="Phone" defaultValue={client?.phone} />
      <Field name="email" label="Email" type="email" defaultValue={client?.email} />
      <Field name="line_id" label="LINE ID" defaultValue={client?.line_id} />
      <Field name="tax_id" label="Tax ID (13 digits)" defaultValue={client?.tax_id} hint="Only if the client provided it" />
      <Field name="address" label="Address" defaultValue={client?.address} />
      <Field name="notes" label="Notes" textarea defaultValue={client?.notes} className="sm:col-span-2" />
      <div className="sm:col-span-2"><SubmitButton>{client ? "Save changes" : "Add client"}</SubmitButton></div>
    </ActionForm>
  );
}
