import { describe, expect, it } from "vitest";
import { describeSchedule, nextRun, planTick, scheduleSchema, type Schedule } from "../src/lib/workflows/schedule";
import { runScheduler, type DueTrigger, type SchedulerPorts } from "../src/lib/workflows/scheduler";
import { fireEvent, matchesTrigger, triggerConfig } from "../src/lib/workflows/dispatch";
import { compileGraph } from "../src/lib/workflows/builder/compile";
import { emptyGraph } from "../src/lib/workflows/builder/model";
import { graphSchema } from "../src/lib/workflows/builder/graph-schema";
import { TRIGGER_CATALOG } from "../src/lib/workflows/builder/catalog";

const d = (s: string) => new Date(s);

describe("schedule validation", () => {
  it("accepts the three cadences and rejects anything else", () => {
    for (const ok of [{ cadence: "interval", everyMinutes: 15 }, { cadence: "daily", time: "09:30" }, { cadence: "weekly", weekday: 0, time: "23:59" }]) expect(scheduleSchema.safeParse(ok).success).toBe(true);
    for (const bad of [{ cadence: "interval", everyMinutes: 5 }, { cadence: "interval", everyMinutes: 1441 }, { cadence: "interval", everyMinutes: 15.5 }, { cadence: "daily", time: "24:00" }, { cadence: "daily", time: "9:00" },
      { cadence: "weekly", weekday: 7, time: "09:00" }, { cadence: "cron", expr: "* * * * *" }, { cadence: "daily", time: "09:00", extra: 1 }, {}]) expect(scheduleSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("nextRun (Asia/Bangkok, UTC+7)", () => {
  const daily: Schedule = { cadence: "daily", time: "09:00" };        // 02:00 UTC
  it("daily: later today or tomorrow, always strictly after", () => {
    expect(nextRun(daily, d("2026-12-14T01:00:00Z")).toISOString()).toBe("2026-12-14T02:00:00.000Z");
    expect(nextRun(daily, d("2026-12-14T02:00:00Z")).toISOString()).toBe("2026-12-15T02:00:00.000Z");
    expect(nextRun(daily, d("2026-12-14T23:00:00Z")).toISOString()).toBe("2026-12-15T02:00:00.000Z");
  });
  it("daily: uses the Bangkok date, not the UTC date", () => {
    // 20:00 UTC on the 14th is 03:00 on the 15th in Bangkok -> 09:00 Bangkok on the 15th = 02:00 UTC the 15th
    expect(nextRun(daily, d("2026-12-14T20:00:00Z")).toISOString()).toBe("2026-12-15T02:00:00.000Z");
    expect(nextRun({ cadence: "daily", time: "00:30" }, d("2026-12-14T10:00:00Z")).toISOString()).toBe("2026-12-14T17:30:00.000Z");
  });
  it("weekly: next matching weekday (0 = Sunday), a week ahead if today's time has passed", () => {
    const mon: Schedule = { cadence: "weekly", weekday: 1, time: "09:00" };       // 2026-12-14 is a Monday
    expect(nextRun(mon, d("2026-12-14T01:00:00Z")).toISOString()).toBe("2026-12-14T02:00:00.000Z");
    expect(nextRun(mon, d("2026-12-14T03:00:00Z")).toISOString()).toBe("2026-12-21T02:00:00.000Z");
    expect(nextRun({ cadence: "weekly", weekday: 0, time: "09:00" }, d("2026-12-14T03:00:00Z")).toISOString()).toBe("2026-12-20T02:00:00.000Z");
  });
  it("interval: adds the interval", () => expect(nextRun({ cadence: "interval", everyMinutes: 90 }, d("2026-12-14T00:00:00Z")).toISOString()).toBe("2026-12-14T01:30:00.000Z"));
  it("is always in the future and never skips a day over a month/year boundary", () => {
    for (const t of ["2026-12-31T20:00:00Z", "2027-02-28T18:00:00Z", "2028-02-28T18:00:00Z"]) {
      const n = nextRun(daily, d(t)); expect(n.getTime()).toBeGreaterThan(d(t).getTime()); expect(n.getTime() - d(t).getTime()).toBeLessThanOrEqual(86_400_000);
    }
  });
  it("describes itself", () => { expect(describeSchedule({ cadence: "interval", everyMinutes: 120 })).toBe("every 2 h"); expect(describeSchedule({ cadence: "weekly", weekday: 5, time: "17:00" })).toContain("Friday"); });
});

describe("planTick", () => {
  const s: Schedule = { cadence: "daily", time: "09:00" };
  it("initialises without firing", () => expect(planTick(s, null, d("2026-12-14T00:00:00Z"))).toMatchObject({ fire: false, scheduled: null, next: d("2026-12-14T02:00:00Z") }));
  it("does nothing before the time", () => expect(planTick(s, d("2026-12-14T02:00:00Z"), d("2026-12-14T01:00:00Z")).fire).toBe(false));
  it("fires once for a long outage and jumps past all missed runs", () => {
    const p = planTick(s, d("2026-12-01T02:00:00Z"), d("2026-12-14T05:00:00Z"));
    expect(p.fire).toBe(true); expect(p.scheduled).toEqual(d("2026-12-01T02:00:00Z")); expect(p.next).toEqual(d("2026-12-15T02:00:00Z"));
  });
});

function ports(over: Partial<SchedulerPorts> & { due?: DueTrigger[] } = {}) {
  const calls = { advance: [] as unknown[][], enqueue: [] as { key: string; input: Record<string, unknown> }[] };
  const due = over.due ?? [];
  const p: SchedulerPorts = {
    dueTriggers: async () => due,
    advance: async (...a) => { calls.advance.push(a); return true; },
    enqueue: async (a) => { calls.enqueue.push(a); return { executionId: "x1", created: true }; },
    overdueTasks: async () => [], fireOverdue: async () => [], ...over,
  };
  return { p, calls };
}
const trig = (over: Partial<DueTrigger> = {}): DueTrigger => ({ id: "t1", workflow_id: "w1", workspace_id: "s1", config: { schedule: { cadence: "daily", time: "09:00" } }, next_run_at: "2026-12-14T02:00:00Z", ...over });

describe("runScheduler", () => {
  const now = d("2026-12-14T02:05:00Z");
  it("fires a due trigger once with a stable idempotency key and moves it forward", async () => {
    const { p, calls } = ports({ due: [trig()] });
    const r = await runScheduler(p, now);
    expect(r).toMatchObject({ fired: 1, executionIds: ["x1"] });
    expect(calls.enqueue[0].key).toBe("schedule:t1:2026-12-14T02:00:00.000Z");
    expect(calls.advance[0]).toEqual(["t1", "2026-12-14T02:00:00Z", d("2026-12-15T02:00:00Z"), true]);
  });
  it("does not fire when another worker already advanced the trigger", async () => {
    const { p, calls } = ports({ due: [trig()], advance: async () => false });
    expect(await runScheduler(p, now)).toMatchObject({ fired: 0, skipped: 1 }); expect(calls.enqueue).toHaveLength(0);
  });
  it("initialises a new trigger without running it", async () => {
    const { p, calls } = ports({ due: [trig({ next_run_at: null })] });
    expect(await runScheduler(p, now)).toMatchObject({ initialised: 1, fired: 0 }); expect(calls.enqueue).toHaveLength(0);
    expect(calls.advance[0][3]).toBe(false);
  });
  it("ignores malformed schedule config instead of firing", async () => {
    const { p, calls } = ports({ due: [trig({ config: { schedule: { cadence: "cron", expr: "* * * * *" } } }), trig({ id: "t2", config: {} }), trig({ id: "t3", config: null })] });
    expect(await runScheduler(p, now)).toMatchObject({ invalid: 3, fired: 0 }); expect(calls.advance).toHaveLength(0); expect(calls.enqueue).toHaveLength(0);
  });
  it("does not double count a duplicate execution and reports overdue tasks", async () => {
    const { p } = ports({ due: [trig()], enqueue: async () => ({ executionId: "x1", created: false }), overdueTasks: async () => [{ id: "k", workspace_id: "s1", project_id: null, title: "T", priority: "high", due_date: "2026-12-10" }], fireOverdue: async () => ["x9"] });
    const r = await runScheduler(p, now);
    expect(r.executionIds).toEqual(["x9"]); expect(r.overdue).toBe(1);
  });
});

describe("trigger configuration", () => {
  it("accepts schedule config and still rejects unknown keys", () => {
    expect(triggerConfig.safeParse({ schedule: { cadence: "daily", time: "09:00" } }).success).toBe(true);
    expect(triggerConfig.safeParse({ schedule: { cadence: "daily", time: "09:00" }, code: "x" }).success).toBe(false);
    expect(matchesTrigger({ filter: { priority: "urgent" } }, { priority: "urgent" })).toBe(true);
    expect(matchesTrigger({ filter: { priority: "urgent" } }, { priority: "low" })).toBe(false);
  });
  it("the builder compiles a schedule trigger and refuses a missing one", () => {
    const g = emptyGraph(); g.nodes = [{ id: "a1", type: "action", key: "s", action: "log", params: { message: "x" }, maxAttempts: 1, backoff: "fixed", baseDelayMs: 1000, maxDelayMs: 1000, timeoutMs: 10000, onFailure: "fail" } as never];
    g.trigger = { kind: "schedule", filter: [] };
    expect(compileGraph(g).issues.some((i) => i.nodeId === "trigger" && i.severity === "error")).toBe(true);
    g.trigger = { kind: "schedule", filter: [], schedule: { cadence: "weekly", weekday: 2, time: "08:15" } };
    const c = compileGraph(g);
    expect(c.issues.filter((i) => i.nodeId === "trigger")).toEqual([]); expect(c.trigger.config.schedule).toEqual({ cadence: "weekly", weekday: 2, time: "08:15" });
    const gs = graphSchema.safeParse(g); expect(gs.success, JSON.stringify(gs.success ? '' : gs.error.issues)).toBe(true);
    expect(graphSchema.safeParse({ ...g, trigger: { kind: "schedule", filter: [], schedule: { cadence: "cron" } } }).success).toBe(false);
  });
  it("the catalog marks every non-webhook trigger as wired and schedule as available", () => {
    for (const [k, v] of Object.entries(TRIGGER_CATALOG)) if (k !== "webhook" && k !== "manual") expect(v.available && v.wired, k).toBe(true);
    expect(TRIGGER_CATALOG.webhook.available).toBe(false);
  });
});

describe("fireEvent as the system worker", () => {
  const fake = (rpcs: string[]) => ({
    from: () => { const q: Record<string, unknown> = {}; for (const m of ["select", "eq", "is"]) q[m] = () => q;
      (q as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: [{ id: "t1", workflow_id: "w1", config: {} }], error: null }); return q; },
    rpc: async (name: string) => { rpcs.push(name); return { data: [{ execution_id: "e1", created: true }], error: null }; },
  }) as never;
  it("uses the service-role-only enqueue function, never the per-user one", async () => {
    const calls: string[] = [];
    await fireEvent(fake(calls), { kind: "task_overdue", workspaceId: "s", eventId: "k", payload: {}, system: true });
    await fireEvent(fake(calls), { kind: "task_created", workspaceId: "s", eventId: "k2", payload: {} });
    expect(calls).toEqual(["system_enqueue_workflow_execution", "enqueue_workflow_execution"]);
  });
  it("one failing overdue task does not stop the rest", async () => {
    let n = 0;
    const { p } = ports({ overdueTasks: async () => ["a", "b"].map((id) => ({ id, workspace_id: "s", project_id: null, title: "T", priority: "low", due_date: "2026-12-10" })),
      fireOverdue: async () => { if (n++ === 0) throw new Error("boom"); return ["x2"]; } });
    expect(await runScheduler(p, d("2026-12-14T00:00:00Z"))).toMatchObject({ failed: 1, overdue: 1, executionIds: ["x2"] });
  });
});
