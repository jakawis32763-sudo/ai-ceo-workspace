import Link from "next/link";
import { getAppContext } from "@/lib/context";
import { getAgent, ORCHESTRATOR_KEY } from "@/lib/agents/registry";
import { canRunPlan } from "@/lib/agents/policy";
import { loadAgentStates } from "@/lib/agents/service";
import { approvalKindLabel, taskStatusLabel } from "@/lib/labels";
import { dateTime } from "@/lib/format";
import type { AgentTask } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";
import { approvePlan, cancelPlan, retryTask, runPlan, runTask } from "../actions";

export const metadata = { title: "Agent task plans" };
export const maxDuration = 300; // running tasks calls the AI provider

const tone = (s: AgentTask["status"]) => s === "succeeded" ? "ok" : s === "failed" ? "bad" : s === "running" ? "warn" : s === "queued" ? "lav" : "default";

export default async function TasksPage() {
  const { supabase, org, scopeIds, wsById } = await getAppContext();
  const states = await loadAgentStates(supabase, org.id);
  const { data } = await supabase.from("agent_tasks").select("*").in("workspace_id", scopeIds)
    .order("created_at", { ascending: false }).order("position").limit(200);
  const tasks = (data ?? []) as AgentTask[];
  const plans = new Map<string, AgentTask[]>();
  for (const t of tasks) plans.set(t.plan_id, [...(plans.get(t.plan_id) ?? []), t]);
  const oneClick = canRunPlan(states.get(ORCHESTRATOR_KEY)!.autonomy);

  return (
    <>
      <PageHeader title="Agent task plans" subtitle="Plans proposed by the CEO Orchestrator. Nothing runs until you approve it."
        actions={<Link href="/agents" className="btn-ghost">AI Agent Team</Link>} />
      {plans.size === 0 ? <Empty action={<Link href="/agents" className="btn-primary">Ask the team</Link>}>No plans yet.</Empty> : (
        <div className="space-y-4">
          {[...plans.entries()].map(([planId, list]) => {
            const sorted = [...list].sort((a, b) => a.position - b.position);
            const first = sorted[0];
            const allProposed = sorted.every((t) => t.status === "proposed");
            const hasQueued = sorted.some((t) => t.status === "queued");
            const open = sorted.some((t) => ["proposed", "queued", "failed"].includes(t.status));
            return (
              <Card key={planId} title={<span className="flex items-center gap-2"><WsTag code={wsById.get(first.workspace_id)?.code ?? "?"} />{first.title}{sorted.length > 1 && <span className="text-fog-400"> + {sorted.length - 1} more</span>}</span>}
                action={<span className="text-xs text-fog-400">{dateTime(first.created_at)}</span>}>
                <ol className="space-y-3">
                  {sorted.map((t, i) => {
                    const prevDone = sorted.slice(0, i).every((p) => p.status === "succeeded" || p.status === "cancelled");
                    const agent = getAgent(t.agent_key);
                    const stuck = t.status === "running" && t.started_at && Date.now() - new Date(t.started_at).getTime() > 10 * 60_000;
                    return (
                      <li key={t.id} className="rounded-lg border border-ink-800 p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-fog-400">{i + 1}.</span>
                          <span className="text-sm font-medium">{t.title}</span>
                          <Badge tone={tone(t.status)}>{taskStatusLabel[t.status]}</Badge>
                          <Badge>{agent?.name ?? t.agent_key}</Badge>
                          {t.approval_kind && <Badge tone="lav" title="Result goes to the Approval Center">approval: {approvalKindLabel[t.approval_kind] ?? t.approval_kind}</Badge>}
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs text-fog-300">{t.instruction}</p>
                        {t.error && <p className="mt-2 text-xs text-bad">{t.error}</p>}
                        {t.result && (
                          <details className="mt-2" open={t.status === "succeeded" && sorted.length === 1}>
                            <summary className="cursor-pointer text-xs text-lav-300">Result{t.model ? ` · ${t.model}` : ""}</summary>
                            <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-ink-900 p-3 text-sm leading-relaxed">{t.result}</p>
                          </details>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {t.status === "queued" && prevDone && (
                            <ActionForm action={runTask}><input type="hidden" name="task_id" value={t.id} /><SubmitButton pendingLabel="Running… (up to a minute)">Run this task</SubmitButton></ActionForm>
                          )}
                          {t.status === "queued" && !prevDone && <span className="text-xs text-fog-400">Waiting for the earlier tasks.</span>}
                          {(t.status === "failed" || stuck) && (
                            <ActionForm action={retryTask}><input type="hidden" name="task_id" value={t.id} /><SubmitButton variant="ghost">Retry</SubmitButton></ActionForm>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
                {open && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-800 pt-4">
                    {allProposed && <ActionForm action={approvePlan}><input type="hidden" name="plan_id" value={planId} /><SubmitButton>Approve plan</SubmitButton></ActionForm>}
                    {hasQueued && oneClick && <ActionForm action={runPlan}><input type="hidden" name="plan_id" value={planId} /><SubmitButton pendingLabel="Running the plan…">Run all</SubmitButton></ActionForm>}
                    <ActionForm action={cancelPlan}><input type="hidden" name="plan_id" value={planId} /><SubmitButton variant="ghost" confirm="Cancel the unfinished tasks of this plan?">Cancel plan</SubmitButton></ActionForm>
                  </div>
                )}
                {hasQueued && !oneClick && <p className="mt-3 text-xs text-fog-400">Run the tasks one by one. Raise the CEO Orchestrator to level 4 to run a whole plan with one click.</p>}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
