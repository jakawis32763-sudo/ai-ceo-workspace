import Link from "next/link";
import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { getAgent } from "@/lib/agents/registry";
import { AUTONOMY_LABELS } from "@/lib/agents/policy";
import { effectiveConfig, type AgentSettingsRow } from "@/lib/agents/orchestration/config";
import { TOOL_DEFS } from "@/lib/agents/orchestration/tool-defs";
import { ActionForm, Checkbox, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, PageHeader, WsTag } from "@/components/ui";
import { runAgentTest, saveAgentConfig } from "../actions";

export const maxDuration = 120;

export default async function ConfigureAgent({ params }: { params: Promise<{ key: string }> }) {
  const agent = getAgent((await params).key);
  if (!agent) notFound();
  const { supabase, org, workspaces, scopeIds, isOwner } = await getAppContext();
  const [{ data: row }, { data: brandRows }] = await Promise.all([
    supabase.from("agent_settings").select("*").eq("org_id", org.id).eq("agent_key", agent.key).maybeSingle(),
    supabase.from("brands").select("id,workspace_id,name").in("workspace_id", scopeIds).neq("status", "archived").order("name"),
  ]);
  const c = effectiveConfig(agent, (row ?? null) as AgentSettingsRow | null);
  const eligible = workspaces.filter((w) => agent.kinds.includes(w.kind));
  const code = new Map(workspaces.map((w) => [w.id, w.code]));
  const brands = (brandRows ?? []) as { id: string; workspace_id: string; name: string }[];

  return (
    <>
      <PageHeader title={agent.name} subtitle={`${agent.nameTh} · ${agent.role}`}
        actions={<><Badge tone={c.enabled ? "ok" : "default"}>{c.enabled ? `Level ${c.autonomy}` : "Off"}</Badge><Link href="/agents/manager" className="btn-ghost">Agent Manager</Link></>} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Role and permissions">
          {!isOwner && <p className="mb-2 text-xs text-fog-400">Only the owner can change these settings.</p>}
          <ActionForm action={saveAgentConfig} className="grid gap-3">
            <input type="hidden" name="agent_key" value={agent.key} />
            <Checkbox name="enabled" label="Enabled" defaultChecked={c.enabled} />
            <Field name="autonomy" label="Autonomy level" defaultValue={String(c.autonomy)}
              options={([1, 2, 3, 4, 5] as const).map((n) => ({ value: String(n), label: AUTONOMY_LABELS[n] }))} />
            <Field name="model_tier" label="Model" defaultValue={c.tier ?? ""} hint="Advanced costs more per run and counts against the AI budget."
              options={[{ value: "", label: agent.advanced ? "Default (advanced for this role)" : "Default (standard)" }, { value: "light", label: "Standard" }, { value: "advanced", label: "Advanced" }]} />
            <Field name="instructions_extra" label="Extra instructions" textarea rows={4} defaultValue={c.extraInstructions}
              hint="Added to the role. They can add detail but never override the safety rules." />
            <div>
              <p className="label">Data this agent may read (read-only, one workspace at a time)</p>
              <div className="mt-1 grid gap-1">
                {TOOL_DEFS.map((t) => (
                  <label key={t.key} className="flex items-start gap-2 text-sm text-fog-300">
                    <input type="checkbox" name="tools" value={t.key} defaultChecked={c.tools.includes(t.key)} className="mt-1 size-4 accent-lav-400" />
                    <span>{t.label}<span className="block text-xs text-fog-400">{t.description}</span></span>
                  </label>
                ))}
              </div>
            </div>
            <div>
              <p className="label">Workspaces it may work in</p>
              <div className="mt-1 grid gap-1">
                {eligible.map((w) => <Checkbox key={w.id} name={`ws_${w.id}`} label={`${w.code} · ${w.name}`} defaultChecked={!c.allowedWorkspaces || c.allowedWorkspaces.includes(w.id)} />)}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="max_runs_per_day" label="Max runs per day" type="number" defaultValue={c.maxRunsPerDay ?? ""} hint="Blank = no limit (the AI budget still applies)." />
              <Field name="max_output_tokens" label="Max answer length (tokens)" type="number" defaultValue={String(c.maxOutputTokens)} hint="200 – 4000." />
            </div>
            <Checkbox name="require_approval" label="Always send this agent&apos;s output to the Approval Center" defaultChecked={c.requireApproval || agent.approvalKinds.length > 0} />
            {agent.approvalKinds.length > 0 && <p className="text-xs text-fog-400">This role&apos;s output is always approved by you, whatever this box says.</p>}
            {isOwner && <div><SubmitButton>Save</SubmitButton></div>}
          </ActionForm>
        </Card>

        <Card title="Try it (tracked run)">
          <p className="mb-3 text-xs text-fog-400">Runs with exactly the settings saved on the left. The run, the data it read and its cost are recorded.</p>
          <ActionForm action={runAgentTest} className="grid gap-3">
            <input type="hidden" name="agent_key" value={agent.key} />
            <Field name="workspace_id" label="Workspace" required defaultValue={eligible[0]?.id}
              options={eligible.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
            <Field name="brand_id" label="Brand (optional)" defaultValue=""
              options={[{ value: "", label: "— none —" }, ...brands.map((b) => ({ value: b.id, label: `${code.get(b.workspace_id)} · ${b.name}` }))]} />
            <Field name="instruction" label="Request" textarea rows={4} required />
            <div><SubmitButton pendingLabel="Running… (up to a minute)">Run agent</SubmitButton></div>
          </ActionForm>
          <div className="mt-3 flex flex-wrap gap-1.5">{eligible.map((w) => <WsTag key={w.id} code={w.code} name={w.name} />)}</div>
        </Card>
      </div>
    </>
  );
}
