import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TOOL_KEYS } from "./tool-defs";

export type ToolCall = { tool: string; ok: boolean; rows: number; ms: number; error?: string };
const DONE = "(completed,invoiced,paid,cancelled)";
const MAX_FACTS_CHARS = 6000;

type Row = Record<string, unknown>;
const line = (r: Row, keys: string[]) => keys.map((k) => (r[k] === null || r[k] === undefined || r[k] === "" ? null : `${k}: ${String(r[k]).slice(0, 200)}`)).filter(Boolean).join(" · ");

/**
 * Runs ONLY the tools the caller passes in, each limited to one workspace by an explicit filter on top of Row Level Security.
 * A tool that fails is logged and skipped: an agent never gets more data than its scope, and a broken tool never breaks the run.
 */
export async function runTools(supabase: SupabaseClient, a: { workspaceId: string; brandId?: string | null; tools: string[] }):
  Promise<{ facts: string; calls: ToolCall[] }> {
  const calls: ToolCall[] = [];
  const sections: string[] = [];
  for (const tool of a.tools) {
    if (!TOOL_KEYS.includes(tool)) { calls.push({ tool, ok: false, rows: 0, ms: 0, error: "unknown tool" }); continue; }
    const t0 = Date.now();
    try {
      let rows: Row[] = []; let title = ""; let cols: string[] = [];
      if (tool === "workspace.tasks") {
        title = "Open tasks"; cols = ["title", "status", "priority", "due_date"];
        const r = await supabase.from("tasks").select(cols.join(",")).eq("workspace_id", a.workspaceId).not("status", "in", DONE).order("due_date", { ascending: true, nullsFirst: false }).limit(25);
        if (r.error) throw new Error(r.error.message); rows = (r.data ?? []) as unknown as Row[];
      } else if (tool === "workspace.projects") {
        title = "Open projects"; cols = ["name", "status", "priority", "due_date"];
        const r = await supabase.from("projects").select(cols.join(",")).eq("workspace_id", a.workspaceId).not("status", "in", DONE).order("due_date", { ascending: true, nullsFirst: false }).limit(25);
        if (r.error) throw new Error(r.error.message); rows = (r.data ?? []) as unknown as Row[];
      } else if (tool === "workspace.approvals") {
        title = "Pending approvals"; cols = ["title", "kind"];
        const r = await supabase.from("approval_requests").select(cols.join(",")).eq("workspace_id", a.workspaceId).eq("status", "pending").limit(15);
        if (r.error) throw new Error(r.error.message); rows = (r.data ?? []) as unknown as Row[];
      } else if (tool === "workspace.memory") {
        title = "Owner-approved memory"; cols = ["category", "content"];
        let q = supabase.from("memories").select(cols.join(",")).eq("workspace_id", a.workspaceId).eq("status", "approved").order("created_at", { ascending: false }).limit(30);
        q = a.brandId ? q.or(`brand_id.is.null,brand_id.eq.${a.brandId}`) : q.is("brand_id", null);
        const r = await q; if (r.error) throw new Error(r.error.message); rows = (r.data ?? []) as unknown as Row[];
      } else if (tool === "workspace.brand") {
        title = "Brand guidelines"; cols = ["name", "tone_of_voice", "target_audience", "content_strategy", "preferences"];
        if (a.brandId) {
          const r = await supabase.from("brands").select(cols.join(",")).eq("id", a.brandId).eq("workspace_id", a.workspaceId).maybeSingle();
          if (r.error) throw new Error(r.error.message); rows = r.data ? [r.data as unknown as Row] : [];
        }
      }
      calls.push({ tool, ok: true, rows: rows.length, ms: Date.now() - t0 });
      sections.push(`## ${title}\n${rows.length ? rows.map((r) => `- ${line(r, cols)}`).join("\n") : "(none)"}`);
    } catch (e) {
      calls.push({ tool, ok: false, rows: 0, ms: Date.now() - t0, error: e instanceof Error ? e.message.slice(0, 120) : "failed" });
    }
  }
  let facts = sections.join("\n\n");
  if (facts.length > MAX_FACTS_CHARS) facts = `${facts.slice(0, MAX_FACTS_CHARS)}\n(truncated)`;
  return { facts, calls };
}
