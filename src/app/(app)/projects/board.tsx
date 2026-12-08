"use client";

import { useState, useTransition } from "react";
import { clsx } from "clsx";
import { WORK_STATUSES, priorityLabel, workStatusLabel } from "@/lib/labels";
import type { Priority, WorkStatus } from "@/lib/types";
import { moveCard } from "./actions";
import { StatusSelect } from "./status-select";

export type BoardCard = {
  id: string; title: string; subtitle: string; status: WorkStatus; priority: Priority;
  due: string | null; late: boolean; ws: string; demo: boolean; progress: number | null;
};

const COLUMNS = WORK_STATUSES.filter((s) => s !== "cancelled");
const prioDot: Record<Priority, string> = { low: "bg-fog-400", medium: "bg-lav-400", high: "bg-warn", urgent: "bg-bad" };

/** Drag a card to another column to change its status. The select on each card is the touch/keyboard fallback. */
export function Board({ table, cards }: { table: "projects" | "tasks"; cards: BoardCard[] }) {
  const [items, setItems] = useState(cards);
  const [over, setOver] = useState<WorkStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  // Re-sync when the server sends fresh data (after revalidation).
  const [prev, setPrev] = useState(cards);
  if (prev !== cards) { setPrev(cards); setItems(cards); }

  function move(id: string, status: WorkStatus) {
    const card = items.find((c) => c.id === id);
    if (!card || card.status === status) return;
    const before = items;
    setItems(items.map((c) => (c.id === id ? { ...c, status } : c)));
    setError(null);
    start(async () => {
      const r = await moveCard(table, id, status);
      if (!r.ok) { setItems(before); setError("Could not move the card (check permissions). Change reverted."); }
    });
  }

  return (
    <div>
      {error && <p role="alert" className="mb-2 text-sm text-bad">{error}</p>}
      <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        <div className="flex gap-3" style={{ minWidth: COLUMNS.length * 232 }}>
          {COLUMNS.map((col) => {
            const list = items.filter((c) => c.status === col);
            return (
              <section
                key={col}
                aria-label={workStatusLabel[col]}
                onDragOver={(e) => { e.preventDefault(); setOver(col); }}
                onDragLeave={() => setOver((o) => (o === col ? null : o))}
                onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) move(id, col); }}
                className={clsx("w-56 shrink-0 rounded-xl border bg-ink-900/60 p-2 transition", over === col ? "border-lav-500" : "border-ink-800")}
              >
                <h3 className="mb-2 flex items-center justify-between px-1 text-xs font-medium text-fog-300">
                  {workStatusLabel[col]}<span className="text-fog-400">{list.length}</span>
                </h3>
                <ul className="flex min-h-16 flex-col gap-2">
                  {list.map((c) => (
                    <li
                      key={c.id}
                      draggable
                      onDragStart={(e) => { e.dataTransfer.setData("text/plain", c.id); e.dataTransfer.effectAllowed = "move"; }}
                      className="cursor-grab rounded-lg border border-ink-700 bg-ink-850 p-2.5 active:cursor-grabbing"
                    >
                      <div className="flex items-start gap-2">
                        <span title={priorityLabel[c.priority]} className={clsx("mt-1.5 size-2 shrink-0 rounded-full", prioDot[c.priority])} />
                        <p className="min-w-0 flex-1 text-sm leading-snug">{c.title}</p>
                        <span className="rounded bg-ink-700 px-1 text-[10px] font-semibold text-fog-300">{c.ws}</span>
                      </div>
                      <p className="mt-1 truncate pl-4 text-[11px] text-fog-400">{c.subtitle}{c.demo ? " · DEMO" : ""}</p>
                      {c.progress !== null && (
                        <div className="ml-4 mt-1.5 h-1 overflow-hidden rounded-full bg-ink-700"><div className="h-full bg-lav-400" style={{ width: `${c.progress}%` }} /></div>
                      )}
                      <div className="mt-2 flex items-center justify-between gap-2 pl-4">
                        <span className={clsx("text-[11px]", c.late ? "text-bad" : "text-fog-400")}>{c.due ?? "no date"}{c.late ? " · late" : ""}</span>
                        <StatusSelect id={c.id} table={table} value={c.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
      <p className="mt-2 text-xs text-fog-400">Drag a card to another column — or use the small menu on the card (works on phones).</p>
    </div>
  );
}
