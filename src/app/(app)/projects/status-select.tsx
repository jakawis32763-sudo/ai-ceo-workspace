"use client";

import { useRef } from "react";
import { WORK_STATUSES, workStatusLabel } from "@/lib/labels";
import type { WorkStatus } from "@/lib/types";
import { setStatus } from "./actions";

export function StatusSelect({ id, table, value }: { id: string; table: "projects" | "tasks"; value: WorkStatus }) {
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form ref={ref} action={setStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="table" value={table} />
      <select name="status" defaultValue={value} key={value} aria-label="Status" onChange={() => ref.current?.requestSubmit()}
        className="rounded-md border border-ink-700 bg-ink-850 px-1.5 py-1 text-xs text-fog-300 outline-none focus:border-lav-500">
        {WORK_STATUSES.map((s) => <option key={s} value={s}>{workStatusLabel[s]}</option>)}
      </select>
    </form>
  );
}
