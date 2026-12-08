import { getAppContext } from "@/lib/context";
import { getAgent } from "@/lib/agents/registry";
import { approvalKindHelp, approvalKindLabel } from "@/lib/labels";
import { dateTime } from "@/lib/format";
import type { ApprovalRequest } from "@/lib/types";
import { ActionForm, Field } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";
import { decideApproval } from "./actions";

export const metadata = { title: "Approval Center" };

export default async function ApprovalsPage() {
  const { supabase, scopeIds, wsById } = await getAppContext();
  const { data } = await supabase.from("approval_requests").select("*").in("workspace_id", scopeIds)
    .order("created_at", { ascending: false }).limit(100);
  const all = (data ?? []) as ApprovalRequest[];
  const pending = all.filter((a) => a.status === "pending");
  const decided = all.filter((a) => a.status !== "pending");

  return (
    <>
      <PageHeader title="Approval Center" subtitle="Everything consequential waits here for your decision. Agents cannot approve their own work." />
      <div className="space-y-6">
        <section>
          <h2 className="mb-2 text-sm font-medium text-fog-300">Waiting for you ({pending.length})</h2>
          {pending.length === 0 ? <Empty>Nothing is waiting. Results that need your approval appear here.</Empty> : (
            <div className="space-y-3">
              {pending.map((a) => {
                const full = typeof a.payload?.result === "string" ? (a.payload.result as string) : a.summary;
                const asked = typeof a.payload?.instruction === "string" ? (a.payload.instruction as string) : null;
                return (
                  <Card key={a.id} title={<span className="flex flex-wrap items-center gap-2"><WsTag code={wsById.get(a.workspace_id)?.code ?? "?"} />{a.title}<Badge tone="lav">{approvalKindLabel[a.kind] ?? a.kind}</Badge>{a.revision_no > 1 && <Badge>revision {a.revision_no}</Badge>}</span>}
                    action={<span className="text-xs text-fog-400">{a.requested_by_agent ? `${getAgent(a.requested_by_agent)?.name ?? a.requested_by_agent} · ` : ""}{dateTime(a.created_at)}</span>}>
                    {asked && <p className="mb-2 whitespace-pre-wrap break-words text-xs text-fog-400">Original request: {asked}</p>}
                    {full && <p className="whitespace-pre-wrap break-words rounded-lg bg-ink-900 p-3 text-sm leading-relaxed">{full}</p>}
                    <p className="mt-2 text-xs text-fog-400">{approvalKindHelp[a.kind] ?? approvalKindHelp.other}</p>
                    <ActionForm action={decideApproval} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
                      <input type="hidden" name="id" value={a.id} />
                      <Field name="note" label="Note (optional)" placeholder="Why? This helps the agents learn your taste." />
                      <button type="submit" name="decision" value="approved" className="btn-primary">Approve</button>
                      <button type="submit" name="decision" value="revision_requested" className="btn-ghost">Request revision</button>
                      <button type="submit" name="decision" value="rejected" className="btn-danger">Reject</button>
                    </ActionForm>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
        <section>
          <h2 className="mb-2 text-sm font-medium text-fog-300">History</h2>
          {decided.length === 0 ? <p className="text-sm text-fog-400">No decisions yet.</p> : (
            <Card>
              <ul className="divide-y divide-ink-800">
                {decided.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                    <WsTag code={wsById.get(a.workspace_id)?.code ?? "?"} />
                    <span className="min-w-0 flex-1 truncate">{a.title}</span>
                    <Badge>{approvalKindLabel[a.kind] ?? a.kind}</Badge>
                    <Badge tone={a.status === "approved" ? "ok" : a.status === "revision_requested" ? "warn" : "bad"}>{a.status === "revision_requested" ? "revision requested" : a.status}</Badge>
                    {a.revision_no > 1 && <Badge title="Earlier versions are kept in this history">revision {a.revision_no}</Badge>}
                    <span className="text-xs text-fog-400">{a.decided_at ? dateTime(a.decided_at) : ""}</span>
                    {a.decision_note && <p className="w-full pl-7 text-xs text-fog-400">“{a.decision_note}”</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </section>
      </div>
    </>
  );
}
