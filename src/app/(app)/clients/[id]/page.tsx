import Link from "next/link";
import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/context";
import type { Client } from "@/lib/types";
import { Card, ErrorNote, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/forms";
import { ClientForm } from "../client-form";
import { deleteClient } from "../actions";

export default async function ClientDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, { error: actionError }] = await Promise.all([params, searchParams]);
  const { supabase, workspaces, wsById } = await getAppContext();
  const { data } = await supabase.from("clients").select("*").eq("id", id).maybeSingle<Client>();
  if (!data) notFound();
  const ws = wsById.get(data.workspace_id);
  return (
    <>
      <PageHeader title={data.name} subtitle={`${ws?.code} · ${ws?.name}`} actions={<Link href="/clients" className="btn-ghost">Back</Link>} />
      {actionError && <div className="mb-4"><ErrorNote>{actionError}</ErrorNote></div>}
      <Card title="Client details"><ClientForm workspaces={workspaces} client={data} /></Card>
      <Card className="mt-4 border-bad/20" title="Danger zone">
        <p className="mb-3 text-sm text-fog-400">Deleting is only possible for clients with no linked brands, projects or ledger entries, and only for workspace admins. Prefer status “Former”.</p>
        <form action={deleteClient}>
          <input type="hidden" name="id" value={data.id} />
          <DeleteButton />
        </form>
      </Card>
    </>
  );
}

function DeleteButton() {
  return <SubmitButton variant="danger" confirm="Delete this client permanently?">Delete client</SubmitButton>;
}
