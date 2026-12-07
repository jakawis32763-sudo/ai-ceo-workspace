import { getAppContext } from "@/lib/context";
import { serverEnv } from "@/lib/env";
import { dateTime } from "@/lib/format";
import { workspaceKindLabel } from "@/lib/labels";
import type { ActivityRow } from "@/lib/types";
import { ActionForm, Checkbox, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";
import { saveWorkspaceDetails, toggleDemo } from "./actions";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase, org, workspaces, demoMode, isOwner, wsById, scopeIds } = await getAppContext();
  const { data: log } = await supabase.from("activity_log").select("id,workspace_id,actor_kind,action,entity,summary,created_at")
    .in("workspace_id", scopeIds).order("created_at", { ascending: false }).limit(50);
  const env = serverEnv();
  const integrations = [
    { name: "Supabase (database, auth, storage)", ok: true, note: "Connected" },
    { name: "Anthropic Claude API", ok: !!env.anthropicKey, note: "ANTHROPIC_API_KEY — used from Phase 3" },
    { name: "OpenAI API", ok: !!env.openaiKey, note: "OPENAI_API_KEY — used from Phase 3" },
    { name: "Meta (Facebook / Instagram) Graph API", ok: false, note: "Phase 5 — needs a Meta app + page tokens" },
    { name: "TikTok Content Posting API", ok: false, note: "Phase 5 — needs an approved TikTok developer app" },
    { name: "Google Calendar", ok: false, note: "Phase 2 — needs Google OAuth client" },
  ];

  return (
    <>
      <PageHeader title="Settings" subtitle={org.name} />
      <div className="grid gap-4 xl:grid-cols-2">
        {workspaces.map((w) => (
          <Card key={w.id} title={<span className="flex items-center gap-2"><WsTag code={w.code} />{w.name}<Badge>{workspaceKindLabel[w.kind]}</Badge></span>}>
            <ActionForm action={saveWorkspaceDetails} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="$id" value={w.id} />
              <Field name="legal_name" label="Legal / display name on documents" defaultValue={w.legal_name} className="sm:col-span-2" />
              <Field name="tax_id" label="Tax ID (13 digits)" defaultValue={w.tax_id} hint="Enter exactly as registered" />
              <Field name="phone" label="Phone" defaultValue={w.phone} />
              <Field name="email" label="Email" defaultValue={w.email} />
              <div className="flex items-end pb-2"><Checkbox name="vat_registered" label="VAT registered" defaultChecked={w.vat_registered} /></div>
              <Field name="address" label="Registered address" textarea defaultValue={w.address} className="sm:col-span-2" />
              <div className="sm:col-span-2"><SubmitButton>Save details</SubmitButton></div>
            </ActionForm>
            {w.kind === "village_admin" && (
              <p className="mt-3 text-xs text-fog-400">Citizen-record features: <b className={w.sensitive_data_enabled ? "text-warn" : "text-fog-300"}>{w.sensitive_data_enabled ? "enabled" : "disabled"}</b>. They stay off until explicitly authorised (Phase 7).</p>
            )}
          </Card>
        ))}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card title="Demo mode">
          <p className="text-sm text-fog-400">Loads clearly labelled <Badge tone="warn">DEMO</Badge> sample clients, projects, tasks and ledger rows so you can explore. Turning it off deletes every demo row and leaves your real data untouched.</p>
          {isOwner ? (
            <form action={toggleDemo} className="mt-3">
              <input type="hidden" name="on" value={demoMode ? "0" : "1"} />
              <SubmitButton variant={demoMode ? "danger" : "ghost"} confirm={demoMode ? "Delete all demo rows?" : undefined}>
                {demoMode ? "Turn off & delete demo data" : "Load demo data"}
              </SubmitButton>
            </form>
          ) : <p className="mt-3 text-xs text-fog-400">Only the owner can change demo mode.</p>}
        </Card>
        <Card title="Integrations">
          <ul className="space-y-2 text-sm">
            {integrations.map((i) => (
              <li key={i.name} className="flex items-start justify-between gap-3">
                <div><p>{i.name}</p><p className="text-xs text-fog-400">{i.note}</p></div>
                <Badge tone={i.ok ? "ok" : "default"}>{i.ok ? "configured" : "not connected"}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-4" title="Activity log (append-only)">
        {(log ?? []).length === 0 ? <Empty>No activity yet.</Empty> : (
          <ul className="divide-y divide-ink-800 text-sm">
            {(log as ActivityRow[]).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <WsTag code={a.workspace_id ? wsById.get(a.workspace_id)?.code ?? "?" : "—"} />
                <span className="text-fog-400">{a.actor_kind}</span>
                <span>{a.action} <span className="text-fog-400">{a.entity}</span></span>
                <span className="min-w-0 flex-1 truncate text-fog-300">{a.summary}</span>
                <span className="text-xs text-fog-400">{dateTime(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
