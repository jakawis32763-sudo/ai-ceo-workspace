import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { AGENTS, FUNCTION_GROUPS, agentName, functionOf } from "@/lib/agents/registry";
import { effectiveConfig, type AgentSettingsRow } from "@/lib/agents/orchestration/config";
import { providerStatuses } from "@/lib/agents/orchestration/providers";
import { bangkokDayStart } from "@/lib/agents/orchestration/run-agent";
import { modelFor } from "@/lib/ai/models";
import { serverEnv } from "@/lib/env";
import { dateTime } from "@/lib/format";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";

export const metadata = { title: "Agent Manager" };

type RunRow = {
  id: string; agent_key: string; workspace_id: string; source: string; status: string; instruction: string; result: string | null; error: string | null;
  model: string | null; cost_thb: number | null; tool_calls: { tool: string; ok: boolean; rows: number }[]; approval_id: string | null; created_at: string;
};
const TONE: Record<string, "ok" | "warn" | "bad" | "default" | "lav"> = { succeeded: "ok", awaiting_approval: "lav", running: "warn", failed: "bad", denied: "bad", rejected: "bad" };

export default async function AgentManager() {
  const { supabase, org, workspaces, scopeIds, isOwner } = await getAppContext();
  const keys = serverEnv();
  const [{ data: settingRows }, { data: runRows }, { data: todayRows }] = await Promise.all([
    supabase.from("agent_settings").select("*").eq("org_id", org.id),
    supabase.from("agent_runs").select("id,agent_key,workspace_id,source,status,instruction,result,error,model,cost_thb,tool_calls,approval_id,created_at")
      .in("workspace_id", scopeIds).order("created_at", { ascending: false }).limit(30),
    supabase.from("agent_runs").select("agent_key").eq("org_id", org.id).neq("status", "denied").gte("created_at", bangkokDayStart(new Date())),
  ]);
  const saved = new Map(((settingRows ?? []) as (AgentSettingsRow & { agent_key: string })[]).map((r) => [r.agent_key, r]));
  const todayBy = new Map<string, number>();
  for (const r of (todayRows ?? []) as { agent_key: string }[]) todayBy.set(r.agent_key, (todayBy.get(r.agent_key) ?? 0) + 1);
  const runs = (runRows ?? []) as RunRow[];
  const wsCode = new Map(workspaces.map((w) => [w.id, w.code]));
  const providers = providerStatuses({ anthropicKey: keys.anthropicKey, openaiKey: keys.openaiKey },
    { light: modelFor("light"), advanced: modelFor("advanced") });

  return (
    <>
      <PageHeader title="Agent Manager" subtitle="Roles, scoped tools, limits and approval gates for every agent. Agents draft; you decide."
        actions={<><Link href="/agents" className="btn-ghost">Agent team</Link><Link href="/approvals" className="btn-ghost">Approvals</Link></>} />

      <Card title="Model providers" className="mb-6">
        <div className="grid gap-3 md:grid-cols-2">
          {providers.map((p) => (
            <div key={p.key} className="rounded-lg border border-ink-600 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{p.label}</p>
                <Badge tone={p.usable ? "ok" : "default"}>{p.usable ? "In use" : p.connected ? "Connected, not used" : "Not connected"}</Badge>
              </div>
              <p className="mt-1 text-xs text-fog-300">{p.note}</p>
              {p.models.length > 0 && <p className="mt-1 text-xs text-fog-400">{p.models.map((m) => `${m.tier === "light" ? "Standard" : "Advanced"}: ${m.model}`).join(" · ")}</p>}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-fog-400">Spending is checked against the monthly AI budget before every call and recorded afterwards. The key never leaves the server.</p>
      </Card>

      <div className="space-y-6">
        {FUNCTION_GROUPS.map((g) => (
          <section key={g.key}>
            <h2 className="mb-2 text-sm font-medium text-fog-300">{g.label}</h2>
            <div className="overflow-x-auto rounded-lg border border-ink-600">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="bg-ink-800 text-fog-400"><tr>
                  <th className="px-3 py-2">Agent</th><th className="px-3 py-2">Level</th><th className="px-3 py-2">Model</th><th className="px-3 py-2">Tools</th>
                  <th className="px-3 py-2">Approval</th><th className="px-3 py-2">Today</th><th className="px-3 py-2" />
                </tr></thead>
                <tbody>
                  {AGENTS.filter((a) => functionOf(a) === g.key).map((a) => {
                    const c = effectiveConfig(a, saved.get(a.key));
                    const used = todayBy.get(a.key) ?? 0;
                    return (
                      <tr key={a.key} className="border-t border-ink-700">
                        <td className="px-3 py-2"><p className="font-medium text-fog-100">{a.name}</p><p className="text-fog-400">{a.key}</p></td>
                        <td className="px-3 py-2">{c.enabled ? <Badge tone="ok">Level {c.autonomy}</Badge> : <Badge>Off</Badge>}</td>
                        <td className="px-3 py-2 text-fog-300">{c.tier === "advanced" ? "Advanced" : c.tier === "light" ? "Standard" : a.advanced ? "Advanced (default)" : "Standard (default)"}</td>
                        <td className="px-3 py-2 text-fog-300">{c.tools.length} read-only{c.allowedWorkspaces ? ` · ${c.allowedWorkspaces.length} workspace(s)` : ""}</td>
                        <td className="px-3 py-2">{c.requireApproval || a.approvalKinds.length > 0 ? <Badge tone="lav">Always</Badge> : <span className="text-fog-400">{c.autonomy >= 4 ? "Not needed" : "Drafts only"}</span>}</td>
                        <td className="px-3 py-2 text-fog-300">{used}{c.maxRunsPerDay ? ` / ${c.maxRunsPerDay}` : ""}</td>
                        <td className="px-3 py-2 text-right"><Link href={`/agents/manager/${a.key}`} className="text-lav-300 hover:underline">{isOwner ? "Configure" : "View"}</Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>

      <h2 className="mb-2 mt-8 text-sm font-medium text-fog-300">Recent runs</h2>
      {runs.length === 0 ? <Empty>No tracked runs yet. Run an agent from its page, or add a “Run AI agent” step to a workflow.</Empty> : (
        <div className="space-y-2">
          {runs.map((r) => (
            <details key={r.id} className="rounded-lg border border-ink-600 bg-ink-800/50 px-3 py-2 text-sm">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                <Badge tone={TONE[r.status] ?? "default"}>{r.status.replace("_", " ")}</Badge>
                <span className="font-medium">{agentName(r.agent_key)}</span>
                <WsTag code={wsCode.get(r.workspace_id) ?? "?"} />
                <span className="text-xs text-fog-400">{r.source} · {dateTime(r.created_at)}{r.cost_thb ? ` · ฿${Number(r.cost_thb).toFixed(2)}` : ""}</span>
              </summary>
              <div className="mt-2 space-y-2 text-xs">
                <p className="text-fog-300"><span className="text-fog-400">Request: </span>{r.instruction}</p>
                {r.tool_calls?.length > 0 && <p className="text-fog-400">Data read: {r.tool_calls.map((t) => `${t.tool}${t.ok ? ` (${t.rows})` : " (failed)"}`).join(", ")}</p>}
                {r.error && <p className="text-bad">{r.error}</p>}
                {r.result && <pre className="whitespace-pre-wrap rounded bg-ink-900 p-2 text-fog-200">{r.result}</pre>}
                {r.approval_id && <Link href="/approvals" className="text-lav-300 hover:underline">Open Approval Center</Link>}
              </div>
            </details>
          ))}
        </div>
      )}
    </>
  );
}
