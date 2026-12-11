import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { AGENTS, FUNCTION_GROUPS, ORCHESTRATOR_KEY, functionOf } from "@/lib/agents/registry";
import { AUTONOMY_LABELS, canPlan } from "@/lib/agents/policy";
import { activeProvider } from "@/lib/agents/provider";
import { loadAgentStates } from "@/lib/agents/service";
import { serverEnv } from "@/lib/env";
import type { Brand } from "@/lib/types";
import { ActionForm, Checkbox, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, PageHeader, WsTag } from "@/components/ui";
import { requestPlan, saveAgentSetting } from "./actions";

export const metadata = { title: "AI Agent Team" };
export const maxDuration = 120; // planning calls the AI provider

export default async function AgentsPage() {
  const { supabase, org, workspaces, scopedWorkspace, isOwner, scopeIds } = await getAppContext();
  const states = await loadAgentStates(supabase, org.id);
  const provider = activeProvider(serverEnv());
  const [{ data: brandRows }, { count: pending }, { count: open }] = await Promise.all([
    supabase.from("brands").select("id,workspace_id,name").in("workspace_id", scopeIds).neq("status", "archived").order("name"),
    supabase.from("approval_requests").select("id", { count: "exact", head: true }).in("workspace_id", scopeIds).eq("status", "pending"),
    supabase.from("agent_tasks").select("id", { count: "exact", head: true }).in("workspace_id", scopeIds).in("status", ["proposed", "queued", "running"]),
  ]);
  const brands = (brandRows ?? []) as Pick<Brand, "id" | "workspace_id" | "name">[];
  const wsCode = new Map(workspaces.map((w) => [w.id, w.code]));
  const orch = states.get(ORCHESTRATOR_KEY)!;
  const defaultWs = scopedWorkspace?.id ?? workspaces[0]?.id;

  return (
    <>
      <PageHeader
        title="AI Agent Team"
        subtitle="23 specialists coordinated by the CEO Orchestrator. Agents draft and recommend; you approve."
        actions={<>
          <Link href="/agents/manager" className="btn-ghost">Agent Manager</Link>
          <Link href="/agents/tasks" className="btn-ghost">Task plans{open ? ` (${open})` : ""}</Link>
          <Link href="/approvals" className="btn-ghost">Approvals{pending ? ` (${pending})` : ""}</Link>
        </>}
      />

      {!provider && (
        <div className="mb-4 rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-sm text-warn">
          <p className="font-medium">AI is not connected yet</p>
          <p className="mt-1 text-fog-300">
            You can browse the team and set autonomy levels now, but chatting and planning need an API key. In Vercel → Settings → Environment Variables
            add <code className="text-lav-300">ANTHROPIC_API_KEY</code> (type: Secret), then Redeploy. The key stays on the server and never reaches the browser.
          </p>
        </div>
      )}
      {provider && <p className="mb-4 text-xs text-fog-400">Connected provider: <span className="text-fog-300">{provider === "anthropic" ? "Anthropic Claude" : "OpenAI"}</span></p>}

      <Card title="Ask the team" className="mb-6">
        {!canPlan(orch.autonomy) || !orch.enabled ? (
          <p className="text-sm text-fog-400">The CEO Orchestrator is {orch.enabled ? "below level 3" : "switched off"}. Raise it to level 3 in the list below so it can plan and delegate.</p>
        ) : (
          <ActionForm action={requestPlan} className="grid gap-3 md:grid-cols-2">
            <Field name="request" label="What do you need?" textarea rows={3} required className="md:col-span-2"
              placeholder="e.g. Plan 7 days of TikTok and Facebook posts for Fairy Nail and Spa about the new December nail designs"
              hint="The orchestrator proposes tasks for specialists. Nothing runs until you approve the plan." />
            <Field name="workspace_id" label="Workspace" required defaultValue={defaultWs}
              options={workspaces.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
            <Field name="brand_id" label="Brand (optional)" defaultValue="" hint="Gives agents the brand identity and your approved memory for it."
              options={[{ value: "", label: "— none —" }, ...brands.map((b) => ({ value: b.id, label: `${wsCode.get(b.workspace_id)} · ${b.name}` }))]} />
            <div className="md:col-span-2"><SubmitButton pendingLabel="Planning… (up to a minute)">Propose a plan</SubmitButton></div>
          </ActionForm>
        )}
      </Card>

      <div className="space-y-6">
        {FUNCTION_GROUPS.map((g) => (
          <section key={g.key}>
            <h2 className="mb-2 text-sm font-medium text-fog-300">{g.label} <span className="text-fog-400">· {g.labelTh}</span></h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {AGENTS.filter((a) => functionOf(a) === g.key).map((a) => {
                const s = states.get(a.key)!;
                return (
                  <Card key={a.key} className="flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{a.name}</p>
                        <p className="truncate text-xs text-fog-400">{a.nameTh}</p>
                      </div>
                      <Badge tone={s.enabled ? "ok" : "default"}>{s.enabled ? `Level ${s.autonomy}` : "Off"}</Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-fog-300">{a.role}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {a.kinds.length < 4 && workspaces.filter((w) => a.kinds.includes(w.kind)).map((w) => <WsTag key={w.id} code={w.code} name={w.name} />)}
                      {a.approvalKinds.length > 0 && <Badge tone="lav" title="Output goes to the Approval Center">needs approval</Badge>}
                    </div>
                    <div className="mt-auto flex items-center gap-2">
                      {s.enabled && <Link href={`/agents/${a.key}`} className="btn-ghost">Chat</Link>}
                    </div>
                    {isOwner && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-fog-400 hover:text-fog-300">Settings</summary>
                        <ActionForm action={saveAgentSetting} className="mt-2 grid gap-2">
                          <input type="hidden" name="agent_key" value={a.key} />
                          <Field name="autonomy" label="Autonomy" defaultValue={String(s.autonomy)}
                            options={([1, 2, 3, 4, 5] as const).map((n) => ({ value: String(n), label: AUTONOMY_LABELS[n] }))} />
                          <Checkbox name="enabled" label="Enabled" defaultChecked={s.enabled} />
                          <div><SubmitButton variant="ghost">Save</SubmitButton></div>
                        </ActionForm>
                      </details>
                    )}
                  </Card>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <p className="mt-6 text-xs text-fog-400">
        Level 1 answers questions · 2 analyses and drafts · 3 plans and delegates · 4 runs an approved plan with one click · 5 proactive monitoring arrives in Phase 8.
        Publishing, sending documents, payments, deletions, tax submissions and legal documents always need your approval, at every level.
      </p>
    </>
  );
}
