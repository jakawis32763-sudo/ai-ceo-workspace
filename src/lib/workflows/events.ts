import { after } from "next/server";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fireEvent, type EventKind } from "./dispatch";
import { runExecution } from "./runner";
import { supabaseStore } from "./store";
import type { JsonObject } from "./types";

/**
 * Called by app actions after the user's own change succeeded. It never throws and never blocks the action:
 * a failure to start automations must not undo or hide the user's change. Runs happen after the response is sent.
 */
export async function emitEvent(supabase: SupabaseClient, e: { kind: EventKind; workspaceId: string; eventId: string; payload: JsonObject }): Promise<void> {
  try {
    const queued = await fireEvent(supabase, e);
    const fresh = queued.filter((q) => q.created).map((q) => q.executionId);
    if (!fresh.length) return;
    after(async () => {
      for (const id of fresh) {
        try { await runExecution(supabaseStore(supabase), id, { worker: `event-${randomUUID()}`, supabase }); }
        catch (err) { console.error("[workflow event run]", err instanceof Error ? err.message : "unknown"); }
      }
    });
  } catch (err) {
    console.error("[workflow event]", e.kind, err instanceof Error ? err.message : "unknown");
  }
}
