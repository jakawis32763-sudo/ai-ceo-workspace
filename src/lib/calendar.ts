import { TZ, addDays } from "./format";
import type { CalendarEvent, LedgerEntry, Project, Task } from "./types";

export type CalItemKind = "event" | "task" | "deadline" | "payment";
export interface CalItem {
  key: string;
  date: string;          // YYYY-MM-DD (Asia/Bangkok)
  time: string | null;   // HH:mm or null for all-day / date-only items
  title: string;
  kind: CalItemKind;
  eventKind?: string;
  refId?: string;        // events: id, so the UI can delete them
  workspace_id: string;
  href: string;
  is_demo: boolean;
}

const dateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

export const bangkokDate = (ts: string) => dateFmt.format(new Date(ts));
export const bangkokTime = (ts: string) => timeFmt.format(new Date(ts));

/** Same day-of-month `months` later, clamped to the month's last day. */
function addMonths(iso: string, months: number, anchorDay: number): string {
  const [y, m] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(anchorDay, last)).padStart(2, "0")}`;
}

/** Dates (within [from,to]) on which an event occurs, honouring its repeat rule. */
export function occurrences(ev: Pick<CalendarEvent, "starts_at" | "repeat" | "repeat_until">, from: string, to: string): string[] {
  const start = bangkokDate(ev.starts_at);
  const until = ev.repeat_until && ev.repeat_until < to ? ev.repeat_until : to;
  const out: string[] = [];
  if (ev.repeat === "none") return start >= from && start <= to ? [start] : [];
  const anchorDay = Number(start.slice(8, 10));
  let i = 0, d = start;
  while (d <= until && i < 1000) {
    if (d >= from) out.push(d);
    i++;
    d = ev.repeat === "daily" ? addDays(start, i) : ev.repeat === "weekly" ? addDays(start, 7 * i) : addMonths(start, i, anchorDay);
  }
  return out;
}

export function buildCalendarItems(input: {
  events: CalendarEvent[]; tasks: Task[]; projects: Project[]; ledger: LedgerEntry[]; from: string; to: string;
}): CalItem[] {
  const { from, to } = input;
  const items: CalItem[] = [];
  for (const e of input.events) {
    for (const date of occurrences(e, from, to)) {
      items.push({
        key: `e-${e.id}-${date}`, date, time: e.all_day ? null : bangkokTime(e.starts_at), title: e.title,
        kind: "event", eventKind: e.kind, refId: e.id, workspace_id: e.workspace_id, href: "/calendar", is_demo: e.is_demo,
      });
    }
  }
  const open = (s: string) => !["completed", "invoiced", "paid", "cancelled"].includes(s);
  for (const t of input.tasks) {
    if (t.due_date && open(t.status) && t.due_date >= from && t.due_date <= to)
      items.push({ key: `t-${t.id}`, date: t.due_date, time: null, title: t.title, kind: "task", workspace_id: t.workspace_id, href: "/projects", is_demo: t.is_demo });
  }
  for (const p of input.projects) {
    if (p.due_date && open(p.status) && p.due_date >= from && p.due_date <= to)
      items.push({ key: `p-${p.id}`, date: p.due_date, time: null, title: `Deadline: ${p.name}`, kind: "deadline", workspace_id: p.workspace_id, href: "/projects", is_demo: p.is_demo });
  }
  for (const l of input.ledger) {
    if (l.status === "expected" && l.due_date && l.due_date >= from && l.due_date <= to)
      items.push({
        key: `l-${l.id}`, date: l.due_date, time: null, kind: "payment", workspace_id: l.workspace_id, href: "/finance", is_demo: l.is_demo,
        title: `${l.entry_type === "income" ? "Receive" : "Pay"}: ${l.description}`,
      });
  }
  return items.sort((a, b) => (a.date + (a.time ?? "00:00")).localeCompare(b.date + (b.time ?? "00:00")) || a.title.localeCompare(b.title));
}

/** Weeks (arrays of 7 ISO dates, Monday first) covering the month of `iso`. */
export function monthGrid(iso: string): string[][] {
  const [y, m] = iso.split("-").map(Number);
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const dow = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7; // Monday = 0
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weeks: string[][] = [];
  let cursor = addDays(first, -dow);
  const end = `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  while (cursor <= end) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(cursor, i)));
    cursor = addDays(cursor, 7);
  }
  return weeks;
}

export function weekOf(iso: string): string[] {
  const dow = (new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7;
  const monday = addDays(iso, -dow);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
