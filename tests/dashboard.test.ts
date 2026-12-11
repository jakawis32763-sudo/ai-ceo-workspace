import { describe, expect, it } from "vitest";
import { ago, aiActivity, buildAttentionFeed, monthlySeries, weeklyCompleted, workflowHealth, type AttentionInput } from "../src/lib/dashboard/model";

const base = (o: Partial<AttentionInput> = {}): AttentionInput => ({
  today: "2026-12-11", overdueTasks: [], pastDueProjects: [], pendingApprovals: [], failedExecutions: [], waitingExecutions: [], failedRuns: [],
  overdueReceivables: 0, budget: { level: "ok", monthSpend: 10, monthly: 300 }, pendingBrands: [], workflowName: (id) => `wf-${id}`, agentName: (k) => k, ...o,
});

describe("attention feed", () => {
  it("is empty when nothing is wrong", () => expect(buildAttentionFeed(base())).toEqual([]));
  it("orders critical before warning before info and links to the right place", () => {
    const f = buildAttentionFeed(base({
      overdueTasks: [{ id: "t1", workspace_id: "w", title: "Call client", due_date: "2026-12-10", priority: "medium" }],
      pendingApprovals: [{ id: "a1", workspace_id: "w", title: "Caption", created_at: "2026-12-11T01:00:00Z" }],
      failedExecutions: [{ id: "e1", workspace_id: "w", workflow_id: "f1", error: "step failed", created_at: "2026-12-11T02:00:00Z" }],
    }));
    expect(f.map((x) => x.severity)).toEqual(["critical", "warn", "info"]);
    expect(f[0]).toMatchObject({ title: "Workflow failed: wf-f1", href: "/workflows/f1" });
    expect(f[2].detail).toBe("Waiting for your decision since today");
  });
  it("escalates urgent or week-old overdue tasks and caps long lists", () => {
    const tasks = Array.from({ length: 8 }, (_, k) => ({ id: `t${k}`, workspace_id: "w", title: `T${k}`, due_date: k === 0 ? "2026-12-01" : "2026-12-10", priority: "low" }));
    const f = buildAttentionFeed(base({ overdueTasks: tasks }));
    expect(f.filter((x) => x.id.startsWith("task-"))).toHaveLength(5);
    expect(f.find((x) => x.id === "task-t0")!.severity).toBe("critical");
    expect(f.find((x) => x.id === "tasks-more")!.title).toBe("3 more overdue tasks");
  });
  it("reports budget states and blocked agent runs without inventing detail", () => {
    const f = buildAttentionFeed(base({ budget: { level: "stopped", monthSpend: 300, monthly: 300 }, failedRuns: [{ id: "r", workspace_id: "w", agent_key: "writer", status: "denied", error: null, created_at: "x" }] }));
    expect(f[0]).toMatchObject({ id: "budget", severity: "critical" });
    expect(f.find((x) => x.id === "run-r")).toMatchObject({ title: "writer was blocked", detail: "No reason recorded" });
    expect(buildAttentionFeed(base({ budget: null }))).toEqual([]);
  });
});

describe("analytics series", () => {
  const e = (d: string, t: string, a: number, status = "settled") => ({ workspace_id: "w", entry_type: t, status, gross_amount: a, document_date: d });
  it("returns six months oldest first, zero-filled, ignoring cancelled and out-of-range entries", () => {
    const s = monthlySeries([e("2026-12-02", "income", 100), e("2026-12-03", "expense", 40), e("2026-10-15", "income", 50), e("2026-12-04", "income", 999, "cancelled"), e("2025-01-01", "income", 7)], "2026-12-11");
    expect(s.map((p) => p.month)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(s[5]).toEqual({ month: "2026-12", income: 100, expenses: 40 });
    expect(s[3].income).toBe(50);
    expect(s[0]).toEqual({ month: "2026-07", income: 0, expenses: 0 });
  });
  it("crosses a year boundary", () => {
    expect(monthlySeries([], "2027-02-10", 4).map((p) => p.month)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });
  it("counts completed tasks per Monday-start week", () => {
    const w = weeklyCompleted([{ completed_at: "2026-12-11T05:00:00Z" }, { completed_at: "2026-12-08T05:00:00Z" }, { completed_at: "2026-11-30T05:00:00Z" }, { completed_at: null }, { completed_at: "2026-01-01T00:00:00Z" }], "2026-12-11", 3);
    expect(w).toEqual([{ weekStart: "2026-11-23", completed: 0 }, { weekStart: "2026-11-30", completed: 1 }, { weekStart: "2026-12-07", completed: 2 }]);
  });
});

describe("monitoring", () => {
  it("summarises workflow health and failure rate over finished runs only", () => {
    const h = workflowHealth([{ status: "completed" }, { status: "completed" }, { status: "completed" }, { status: "failed" }, { status: "queued" }, { status: "waiting_approval" }, { status: "weird" }]);
    expect(h).toMatchObject({ total: 7, failureRatePct: 25, active: 2 });
    expect(workflowHealth([{ status: "queued" }]).failureRatePct).toBeNull();
  });
  it("summarises AI activity and excludes denied runs from cost and ranking", () => {
    const a = aiActivity([{ agent_key: "a", status: "succeeded", cost_thb: 1.5 }, { agent_key: "a", status: "failed", cost_thb: 0.25 }, { agent_key: "b", status: "succeeded", cost_thb: 3 }, { agent_key: "c", status: "denied", cost_thb: 9 }]);
    expect(a).toMatchObject({ runs: 4, costThb: 4.75, byStatus: { succeeded: 2, failed: 1, denied: 1 } });
    expect(a.topAgents.map((x) => x.agent)).toEqual(["a", "b"]);
  });
  it("labels relative time", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect(ago("2026-12-11T11:59:50Z", now)).toBe("just now");
    expect(ago("2026-12-11T11:30:00Z", now)).toBe("30 min ago");
    expect(ago("2026-12-11T07:00:00Z", now)).toBe("5 h ago");
    expect(ago("2026-12-10T08:00:00Z", now)).toBe("yesterday");
    expect(ago("2026-12-01T08:00:00Z", now)).toBe("2026-12-01");
  });
});
