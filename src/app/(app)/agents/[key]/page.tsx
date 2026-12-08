import Link from "next/link";
import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/context";
import { getAgent } from "@/lib/agents/registry";
import { activeProvider } from "@/lib/agents/provider";
import { canChat } from "@/lib/agents/policy";
import { loadAgentStates } from "@/lib/agents/service";
import { serverEnv } from "@/lib/env";
import { dateTime } from "@/lib/format";
import type { Brand, ChatMessageRow, Conversation } from "@/lib/types";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, WsTag } from "@/components/ui";
import { sendMessage } from "../actions";

export const maxDuration = 120;

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  return { title: getAgent((await params).key)?.name ?? "Agent" };
}

export default async function AgentChat({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ c?: string }> }) {
  const { key } = await params;
  const { c } = await searchParams;
  const agent = getAgent(key);
  if (!agent) notFound();
  const { supabase, org, workspaces, scopedWorkspace, scopeIds, wsById } = await getAppContext();
  const states = await loadAgentStates(supabase, org.id);
  const state = states.get(agent.key)!;
  const provider = activeProvider(serverEnv());
  const allowedWs = workspaces.filter((w) => agent.kinds.includes(w.kind));

  const { data: convRows } = await supabase.from("conversations").select("id,workspace_id,brand_id,agent_key,title,updated_at")
    .eq("agent_key", agent.key).in("workspace_id", scopeIds).order("updated_at", { ascending: false }).limit(20);
  const convs = (convRows ?? []) as Conversation[];
  const current = c ? convs.find((x) => x.id === c) ?? null : null;
  const [{ data: msgRows }, { data: brandRows }] = await Promise.all([
    current ? supabase.from("messages").select("id,role,content,provider,model,created_at").eq("conversation_id", current.id).order("id") : Promise.resolve({ data: [] }),
    supabase.from("brands").select("id,workspace_id,name").in("workspace_id", scopeIds).neq("status", "archived").order("name"),
  ]);
  const messages = (msgRows ?? []) as Pick<ChatMessageRow, "id" | "role" | "content" | "provider" | "model" | "created_at">[];
  const brands = (brandRows ?? []) as Pick<Brand, "id" | "workspace_id" | "name">[];
  const wsCode = new Map(workspaces.map((w) => [w.id, w.code]));
  const defaultWs = current?.workspace_id ?? (scopedWorkspace && allowedWs.some((w) => w.id === scopedWorkspace.id) ? scopedWorkspace.id : allowedWs[0]?.id);

  return (
    <>
      <PageHeader title={agent.name} subtitle={`${agent.nameTh} · ${agent.role}`}
        actions={<><Badge tone={state.enabled ? "ok" : "default"}>{state.enabled ? `Level ${state.autonomy}` : "Off"}</Badge><Link href="/agents" className="btn-ghost">All agents</Link></>} />
      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Card title="Conversations" action={<Link href={`/agents/${agent.key}`} className="text-xs text-lav-300 hover:underline">+ New</Link>}>
          {convs.length === 0 ? <p className="text-xs text-fog-400">None yet.</p> : (
            <ul className="space-y-1">
              {convs.map((x) => (
                <li key={x.id}>
                  <Link href={`/agents/${agent.key}?c=${x.id}`} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-ink-850 ${x.id === current?.id ? "bg-ink-800" : ""}`}>
                    <WsTag code={wsById.get(x.workspace_id)?.code ?? "?"} />
                    <span className="truncate">{x.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="min-w-0 space-y-4">
          {!provider && <div className="rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-sm text-warn">AI is not connected yet — add <code>ANTHROPIC_API_KEY</code> in Vercel, then redeploy. You can read past conversations meanwhile.</div>}
          {!state.enabled || !canChat(state.autonomy) ? (
            <Card><p className="text-sm text-fog-400">This agent is switched off. The owner can enable it in <Link href="/agents" className="text-lav-300 underline">AI Agent Team</Link>.</p></Card>
          ) : allowedWs.length === 0 ? (
            <Card><p className="text-sm text-fog-400">No workspace of yours fits this agent.</p></Card>
          ) : (
            <>
              <Card>
                {messages.length === 0 ? <Empty>Ask {agent.name} for a draft or a recommendation. Everything it writes is a draft.</Empty> : (
                  <ul className="space-y-4">
                    {messages.map((m) => (
                      <li key={m.id} className={m.role === "user" ? "ml-auto max-w-[90%] rounded-lg bg-lav-900/40 px-3 py-2" : "max-w-[95%] rounded-lg border border-ink-800 px-3 py-2"}>
                        <p className="mb-1 text-[11px] text-fog-400">
                          {m.role === "user" ? "You" : agent.name} · {dateTime(m.created_at)}{m.model ? ` · ${m.model}` : ""}
                        </p>
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.content}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card title={current ? "Reply" : "New conversation"}>
                <ActionForm action={sendMessage} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="agent_key" value={agent.key} />
                  {current ? (
                    <>
                      <input type="hidden" name="conversation_id" value={current.id} />
                      <input type="hidden" name="workspace_id" value={current.workspace_id} />
                    </>
                  ) : (
                    <>
                      <Field name="workspace_id" label="Workspace" required defaultValue={defaultWs} options={allowedWs.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
                      <Field name="brand_id" label="Brand (optional)" defaultValue="" options={[{ value: "", label: "— none —" }, ...brands.map((b) => ({ value: b.id, label: `${wsCode.get(b.workspace_id)} · ${b.name}` }))]} />
                    </>
                  )}
                  <Field name="message" label="Message" textarea rows={4} required className="sm:col-span-2" />
                  <div className="sm:col-span-2"><SubmitButton pendingLabel="Thinking…">Send</SubmitButton></div>
                </ActionForm>
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}
