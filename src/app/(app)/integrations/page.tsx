import { getAppContext } from "@/lib/context";
import { serverEnv } from "@/lib/env";
import { dateTime } from "@/lib/format";
import { ago } from "@/lib/dashboard/model";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, Stat, WsTag } from "@/components/ui";
import { createEndpoint, revealSecret, revokeEndpoint, rotateSecret } from "./actions";

export const metadata = { title: "Integrations" };

type Endpoint = { id: string; workspace_id: string; name: string; status: string; workflow_id: string; secret_version: number; created_at: string };
type Delivery = { id: number; endpoint_id: string; workspace_id: string; outcome: string; detail: string | null; event_id: string | null; received_at: string };
const OUTCOME_TONE: Record<string, "ok" | "warn" | "bad" | "default"> = { accepted: "ok", duplicate: "default", rejected_signature: "bad", rejected_stale: "warn", rejected_payload: "warn", rejected_rate: "warn", rejected_inactive: "warn", error: "bad" };

export default async function Integrations() {
  const { supabase, workspaces } = await getAppContext();
  const keys = serverEnv();
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const [{ data: epRows, error: epErr }, { data: delRows }, { data: wfRows }] = await Promise.all([
    supabase.from("integration_endpoints").select("id,workspace_id,name,status,workflow_id,secret_version,created_at").order("created_at", { ascending: false }),
    supabase.from("webhook_deliveries").select("id,endpoint_id,workspace_id,outcome,detail,event_id,received_at").gte("received_at", since).order("received_at", { ascending: false }).limit(100),
    supabase.from("workflows").select("id,workspace_id,name,status").eq("status", "active").is("deleted_at", null),
  ]);
  const installed = !epErr;
  const eps = (epRows ?? []) as Endpoint[], dels = (delRows ?? []) as Delivery[];
  const wf = (wfRows ?? []) as { id: string; workspace_id: string; name: string }[];
  const code = new Map(workspaces.map((w) => [w.id, w.code]));
  const wfName = new Map(wf.map((w) => [w.id, w.name]));
  const count = (o: string) => dels.filter((d) => d.outcome === o).length;
  const rejected = dels.filter((d) => d.outcome.startsWith("rejected")).length;
  const now = new Date();

  const providers = [
    { name: "Supabase (database, auth)", ok: true, note: "Connected. Access is enforced by Row Level Security." },
    { name: "Anthropic Claude", ok: !!keys.anthropicKey, note: keys.anthropicKey ? "Key present. Every call goes through the AI budget guard." : "ANTHROPIC_API_KEY is not set." },
    { name: "OpenAI", ok: false, note: keys.openaiKey ? "Key present but not used: its calls would bypass the budget guard." : "Not connected and not used." },
    { name: "Signed webhook intake", ok: (process.env.WEBHOOK_MASTER_SECRET ?? "").length >= 32 && !!process.env.SUPABASE_SERVICE_ROLE_KEY, note: "Needs WEBHOOK_MASTER_SECRET (32+ characters) and SUPABASE_SERVICE_ROLE_KEY on the server." },
    { name: "Scheduled worker (tick)", ok: (process.env.CRON_SECRET ?? "").length >= 16 && !!process.env.SUPABASE_SERVICE_ROLE_KEY, note: "Needs CRON_SECRET and a cron call to /api/workflows/tick. Not scheduled until you configure it." },
    { name: "Meta, TikTok, Google Calendar, LINE", ok: false, note: "Not built. Each needs its own approved developer app; nothing pretends to be connected." },
  ];

  return (
    <>
      <PageHeader title="Integrations" subtitle="What is connected, who may call in, and what happened to each call." />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {providers.map((p) => (
          <Card key={p.name}><div className="flex items-start justify-between gap-2"><p className="text-sm font-medium">{p.name}</p><Badge tone={p.ok ? "ok" : "default"}>{p.ok ? "configured" : "not active"}</Badge></div><p className="mt-1 text-xs text-fog-400">{p.note}</p></Card>
        ))}
      </div>

      {!installed ? <Empty>Integration endpoints are not installed in this database yet. Apply the latest migration first.</Empty> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Accepted · 24 h" value={count("accepted")} tone="ok" />
            <Stat label="Duplicates · 24 h" value={count("duplicate")} />
            <Stat label="Rejected · 24 h" value={rejected} tone={rejected ? "warn" : "default"} hint="bad signature, stale, rate, payload" />
            <Stat label="Errors · 24 h" value={count("error")} tone={count("error") ? "bad" : "default"} />
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Signed webhook endpoints">
              {eps.length === 0 ? <Empty>No endpoints yet.</Empty> : (
                <ul className="divide-y divide-ink-800">
                  {eps.map((e) => (
                    <li key={e.id} className="space-y-2 py-3">
                      <div className="flex flex-wrap items-center gap-2"><WsTag code={code.get(e.workspace_id) ?? "?"} /><span className="min-w-0 flex-1 truncate text-sm font-medium">{e.name}</span>
                        <Badge tone={e.status === "active" ? "ok" : "default"}>{e.status}</Badge></div>
                      <p className="break-all text-xs text-fog-400">POST <code className="text-lav-300">/api/webhooks/{e.id}</code> → {wfName.get(e.workflow_id) ?? "workflow"} · secret v{e.secret_version}</p>
                      {e.status === "active" && (
                        <div className="flex flex-wrap gap-2">
                          <ActionForm action={revealSecret}><input type="hidden" name="id" value={e.id} /><SubmitButton variant="ghost" pendingLabel="…">Reveal secret</SubmitButton></ActionForm>
                          <ActionForm action={rotateSecret}><input type="hidden" name="id" value={e.id} /><SubmitButton variant="ghost" confirm="Rotate the secret? The current one stops working immediately.">Rotate</SubmitButton></ActionForm>
                          <ActionForm action={revokeEndpoint}><input type="hidden" name="id" value={e.id} /><SubmitButton variant="danger" confirm="Revoke this endpoint permanently?">Revoke</SubmitButton></ActionForm>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Create an endpoint">
              {wf.length === 0 ? <Empty>You need an active workflow first (Workflows → publish and activate).</Empty> : (
                <ActionForm action={createEndpoint} resetOnSuccess className="grid gap-3">
                  <Field name="name" label="Name" required hint="For example: Booking system" />
                  <Field name="workspace_id" label="Workspace" required options={[...new Set(wf.map((w) => w.workspace_id))].map((id) => ({ value: id, label: `${code.get(id)} · ${workspaces.find((w) => w.id === id)?.name ?? ""}` }))} />
                  <Field name="workflow_id" label="Workflow to run" required options={wf.map((w) => ({ value: w.id, label: `${code.get(w.workspace_id)} · ${w.name}` }))} hint="Must belong to the chosen workspace." />
                  <SubmitButton>Create endpoint</SubmitButton>
                </ActionForm>
              )}
              <div className="mt-4 rounded-lg border border-ink-700 p-3 text-xs text-fog-300">
                <p className="font-medium text-fog-100">How the sender signs a request</p>
                <p className="mt-1">Send JSON (max 64 KB) with headers <code>X-Timestamp</code> (unix seconds), <code>X-Event-Id</code> (unique per event) and <code>X-Signature: sha256=HMAC_SHA256(secret, timestamp + &quot;.&quot; + body)</code>. Requests older than 5 minutes are refused; a repeated event id never runs twice.</p>
              </div>
            </Card>
          </div>

          <Card className="mt-4" title="Delivery log · last 24 hours" action={<span className="text-xs text-fog-400">outcomes only, no payloads stored</span>}>
            {dels.length === 0 ? <Empty>No calls received in the last 24 hours.</Empty> : (
              <ul className="divide-y divide-ink-800 text-sm">
                {dels.slice(0, 30).map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                    <WsTag code={code.get(d.workspace_id) ?? "?"} /><Badge tone={OUTCOME_TONE[d.outcome] ?? "default"}>{d.outcome.replace("_", " ")}</Badge>
                    <span className="min-w-0 flex-1 truncate text-xs text-fog-400">{eps.find((e) => e.id === d.endpoint_id)?.name ?? "endpoint"}{d.detail ? ` · ${d.detail}` : ""}{d.event_id ? ` · ${d.event_id}` : ""}</span>
                    <span className="text-xs text-fog-400" title={dateTime(d.received_at)}>{ago(d.received_at, now)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
