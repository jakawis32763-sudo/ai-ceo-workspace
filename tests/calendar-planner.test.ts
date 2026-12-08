import { describe, expect, it } from "vitest";
import { bangkokDate, bangkokTime, buildCalendarItems, monthGrid, occurrences, weekOf } from "@/lib/calendar";
import { planDay } from "@/lib/planner";
import type { Task } from "@/lib/types";

const ev = (o: object) => ({ starts_at: "2026-12-10T03:00:00Z", repeat: "none", repeat_until: null, ...o }) as never;

describe("calendar", () => {
  it("converts to Bangkok date/time (UTC+7)", () => {
    expect(bangkokDate("2026-12-10T18:00:00Z")).toBe("2026-12-11");
    expect(bangkokTime("2026-12-10T03:00:00Z")).toBe("10:00");
  });
  it("expands weekly, daily and monthly repeats inside the range", () => {
    expect(occurrences(ev({ repeat: "weekly" }), "2026-12-01", "2026-12-31")).toEqual(["2026-12-10", "2026-12-17", "2026-12-24", "2026-12-31"]);
    expect(occurrences(ev({ repeat: "daily", repeat_until: "2026-12-12" }), "2026-12-01", "2026-12-31")).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(occurrences(ev({ starts_at: "2026-01-31T03:00:00Z", repeat: "monthly" }), "2026-02-01", "2026-03-31")).toEqual(["2026-02-28", "2026-03-31"]);
  });
  it("does not show a non-repeating event outside the range", () => {
    expect(occurrences(ev({}), "2026-12-11", "2026-12-31")).toEqual([]);
  });
  it("builds a month grid starting Monday that covers the whole month", () => {
    const g = monthGrid("2026-12-07");
    expect(g[0][0]).toBe("2026-11-30");
    expect(g.flat()).toContain("2026-12-31");
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(weekOf("2026-12-09")[0]).toBe("2026-12-07");
  });
  it("merges events, open tasks, deadlines and payment dates; skips finished work", () => {
    const items = buildCalendarItems({
      from: "2026-12-01", to: "2026-12-31",
      events: [{ id: "e1", workspace_id: "A", title: "Shoot", kind: "filming", starts_at: "2026-12-10T03:00:00Z", ends_at: null, all_day: false, repeat: "none", repeat_until: null, is_demo: false } as never],
      tasks: [{ id: "t1", workspace_id: "A", title: "Edit", status: "new", due_date: "2026-12-10", is_demo: false }, { id: "t2", workspace_id: "A", title: "Done", status: "completed", due_date: "2026-12-10", is_demo: false }] as never,
      projects: [{ id: "p1", workspace_id: "A", name: "Retainer", status: "in_progress", due_date: "2026-12-31", is_demo: false }] as never,
      ledger: [{ id: "l1", workspace_id: "D", entry_type: "income", status: "expected", description: "Deposit", due_date: "2026-12-15", is_demo: false }, { id: "l2", workspace_id: "D", entry_type: "income", status: "settled", description: "Paid", due_date: "2026-12-16", is_demo: false }] as never,
    });
    expect(items.map((i) => i.kind)).toEqual(["task", "event", "payment", "deadline"]);
    expect(items.find((i) => i.kind === "event")?.time).toBe("10:00");
  });
});

const task = (o: Partial<Task>): Task => ({
  id: Math.random().toString(), workspace_id: "A", project_id: null, brand_id: null, title: "t", status: "new", priority: "medium",
  due_date: null, est_minutes: 60, progress: 0, is_demo: false, ...o,
});

describe("planDay", () => {
  const today = "2026-12-08";
  it("orders overdue, then due today, then due soon, then in-progress", () => {
    const plan = planDay([
      task({ title: "soon", due_date: "2026-12-10" }), task({ title: "today", due_date: today }),
      task({ title: "late", due_date: "2026-12-05", priority: "low" }), task({ title: "wip", status: "in_progress" }),
      task({ title: "far", due_date: "2027-01-30" }),
    ], today);
    expect(plan.scheduled.map((p) => p.task.title)).toEqual(["late", "today", "soon", "wip"]);
  });
  it("uses priority within the same urgency", () => {
    const plan = planDay([task({ title: "m", due_date: today }), task({ title: "u", due_date: today, priority: "urgent" })], today);
    expect(plan.scheduled[0].task.title).toBe("u");
  });
  it("defers what does not fit the day, but always plans the first task", () => {
    const plan = planDay([task({ title: "a", due_date: today, est_minutes: 300 }), task({ title: "b", due_date: today, est_minutes: 120 })], today, { capacityMinutes: 360 });
    expect(plan.scheduled.map((p) => p.task.title)).toEqual(["a"]);
    expect(plan.deferred.map((p) => p.task.title)).toEqual(["b"]);
    const big = planDay([task({ due_date: today, est_minutes: 900 })], today, { capacityMinutes: 360 });
    expect(big.scheduled).toHaveLength(1);
  });
  it("counts remaining time from progress and ignores finished tasks", () => {
    const plan = planDay([task({ due_date: today, est_minutes: 100, progress: 50 }), task({ due_date: today, status: "completed" })], today);
    expect(plan.scheduled).toHaveLength(1);
    expect(plan.scheduled[0].minutes).toBe(50);
  });
});
