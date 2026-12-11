import { describe, expect, it } from "vitest";
import { BUSINESSES, BUSINESS_KEYS, businessKeyOf, profileSchema, readProfile } from "../src/lib/business/registry";
import { CAPABILITIES, ROLES, grantableRoles, roleCan } from "../src/lib/business/permissions";
import { buildExecutiveReport, type ReportInput } from "../src/lib/business/report";
import type { LedgerEntry, Workspace } from "../src/lib/types";

const W = (code: string, name: string, kind: Workspace["kind"], extra: Partial<Workspace> = {}) =>
  ({ id: `ws-${code}`, org_id: "o", kind, code, name, name_th: null, currency: "THB", settings: {}, sensitive_data_enabled: false, ...extra }) as unknown as Workspace;
const A = W("A", "Personal & Freelance", "freelance"), B = W("B", "Fairy Nails & Spa", "freelance"), C = W("C", "Kwanjai Farm", "freelance"),
  D = W("D", "Soon Boonprasertsilp Co., Ltd.", "company"), E = W("E", "Baan Suksamran", "freelance"), F = W("F", "Community & Village Administration (Bang Chan)", "village_admin"), G = W("G", "3D Studio", "studio_3d");

describe("business registry", () => {
  it("identifies the four businesses and the others by name and kind", () => {
    expect([B, C, E, F].map((w) => businessKeyOf(w))).toEqual(["fairy_nails_spa", "kwanjai_farm", "baan_suksamran", "bang_chan_community"]);
    expect([A, D, G].map((w) => businessKeyOf(w))).toEqual(["personal_freelance", "company_stucco", "studio_3d"]);
    expect(businessKeyOf({ ...B, business_key: "kwanjai_farm" })).toBe("kwanjai_farm");        // an explicit key wins
    expect(businessKeyOf({ ...B, business_key: "bogus" })).toBe("fairy_nails_spa");            // an invalid key is ignored
    expect(BUSINESS_KEYS.every((k) => BUSINESSES[k].key === k)).toBe(true);
  });
  it("consolidates exactly the four businesses", () => {
    expect(BUSINESS_KEYS.filter((k) => BUSINESSES[k].consolidate).sort()).toEqual(["baan_suksamran", "bang_chan_community", "fairy_nails_spa", "kwanjai_farm"]);
  });
  it("validates profiles strictly per business", () => {
    const s = profileSchema("baan_suksamran");
    expect(s.parse({ totalUnits: "40", soldUnits: "12", salesChannels: "Facebook\n\n walk-in ", monthlyRevenueTarget: "" }))
      .toEqual({ totalUnits: 40, soldUnits: 12, salesChannels: ["Facebook", "walk-in"] });
    expect(s.safeParse({ totalUnits: 10, soldUnits: 11 }).success).toBe(false);
    expect(s.safeParse({ totalUnits: -1 }).success).toBe(false);
    expect(s.safeParse({ openingHours: "9-5" }).success).toBe(false);                         // another business's field
    expect(profileSchema("fairy_nails_spa").safeParse({ openingHours: "9-18", serviceCategories: Array(21).fill("x") }).success).toBe(false);
  });
  it("Bang Chan has no money or personal-record fields", () => {
    const names = BUSINESSES.bang_chan_community.fields.map((f) => f.name);
    expect(names).not.toContain("monthlyRevenueTarget");
    expect(names.join()).not.toMatch(/citizen|national|idcard|tax/i);
    expect(profileSchema("bang_chan_community").safeParse({ citizenIds: "123" }).success).toBe(false);
  });
  it("drops a stored profile that no longer validates", () => {
    expect(readProfile({ ...B, settings: { profile: { openingHours: "9-18" } } })).toEqual({ openingHours: "9-18" });
    expect(readProfile({ ...B, settings: { profile: { evil: true } } })).toEqual({});
    expect(readProfile({ ...B, settings: {} })).toEqual({});
  });
});

describe("permission matrix", () => {
  it("is monotonic: each role can do everything the role below it can", () => {
    for (let i = 0; i < ROLES.length - 1; i++) for (const c of CAPABILITIES) if (roleCan(ROLES[i + 1], c.key)) expect(roleCan(ROLES[i], c.key), `${ROLES[i]} ${c.key}`).toBe(true);
  });
  it("matches the database rules", () => {
    expect(roleCan("viewer", "view")).toBe(true);
    expect(roleCan("viewer", "edit_work")).toBe(false);
    expect(roleCan("editor", "edit_work")).toBe(true);
    expect(roleCan("editor", "edit_settings")).toBe(false);
    expect(roleCan("editor", "manage_members")).toBe(false);
    expect(roleCan("admin", "manage_members")).toBe(true);
    expect(roleCan("admin", "grant_admin")).toBe(false);
    expect(roleCan("owner", "grant_admin")).toBe(true);
    expect(roleCan(null, "view")).toBe(false);
  });
  it("limits what a workspace admin may grant", () => {
    expect(grantableRoles({ orgRole: "owner", wsRole: "owner" })).toEqual(["admin", "editor", "viewer"]);
    expect(grantableRoles({ orgRole: null, wsRole: "admin" })).toEqual(["editor", "viewer"]);
    expect(grantableRoles({ orgRole: null, wsRole: "editor" })).toEqual([]);
    expect(grantableRoles({ orgRole: null, wsRole: null })).toEqual([]);
  });
});

const entry = (ws: string, type: "income" | "expense", amount: number, over: Partial<LedgerEntry> = {}) => ({
  id: Math.random().toString(), workspace_id: ws, entry_type: type, status: "settled", category: "x", description: "d", client_id: null, gross_amount: amount, vat_amount: 0, wht_amount: 0,
  net_amount: amount, document_date: "2026-12-05", due_date: null, settled_date: "2026-12-06", income_class: null, is_provisional: false, is_demo: false, ...over }) as LedgerEntry;
const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  workspaces: [A, B, C, E, F], projects: [], tasks: [], ledger: [], approvals: [], agentRuns: [], period: { start: "2026-12-01", end: "2026-12-31" }, today: "2026-12-11", includeDemo: false, ...over,
});

describe("executive report", () => {
  it("keeps every business separate and totals only the consolidated ones", () => {
    const r = buildExecutiveReport(input({
      ledger: [entry("ws-B", "income", 1000), entry("ws-C", "income", 500), entry("ws-C", "expense", 200), entry("ws-A", "income", 99999)],
      projects: [{ workspace_id: "ws-B", status: "in_progress" }, { workspace_id: "ws-B", status: "completed" }, { workspace_id: "ws-E", status: "new" }],
      tasks: [{ workspace_id: "ws-B", status: "new", due_date: "2026-12-01", completed_at: null, is_demo: false },
              { workspace_id: "ws-B", status: "completed", due_date: null, completed_at: "2026-12-09T03:00:00Z", is_demo: false }],
      approvals: [{ workspace_id: "ws-E" }], agentRuns: [{ workspace_id: "ws-B", cost_thb: 1.5, status: "succeeded" }, { workspace_id: "ws-B", cost_thb: 9, status: "denied" }],
    }));
    const row = (c: string) => r.rows.find((x) => x.code === c)!;
    expect(row("B")).toMatchObject({ openProjects: 1, openTasks: 1, overdueTasks: 1, completedInPeriod: 1, aiCostThb: 1.5, agentRuns: 1 });
    expect(row("B").finance.income).toBe(1000);
    expect(row("C").finance.net).toBe(300);
    expect(row("A").consolidated).toBe(false);
    expect(r.totals).toMatchObject({ businesses: 4, income: 1500, expenses: 200, net: 1300, openProjects: 2, pendingApprovals: 1 });
    expect(r.warnings.join()).toMatch(/not included in the totals/);
  });
  it("hides demo rows unless demo mode is on", () => {
    const ledger = [entry("ws-B", "income", 100), entry("ws-B", "income", 900, { is_demo: true })];
    expect(buildExecutiveReport(input({ ledger })).totals!.income).toBe(100);
    expect(buildExecutiveReport(input({ ledger, includeDemo: true })).totals!.income).toBe(1000);
  });
  it("does not add money across currencies", () => {
    const r = buildExecutiveReport(input({ workspaces: [B, { ...C, currency: "USD" } as Workspace], ledger: [entry("ws-B", "income", 100), entry("ws-C", "income", 100)] }));
    expect(r.totals).toBeNull();
    expect(r.warnings.join()).toMatch(/different currencies/);
  });
  it("shows target attainment only when the owner set a target", () => {
    const Bt = { ...B, settings: { profile: { monthlyRevenueTarget: 2000 } } } as Workspace;
    const r = buildExecutiveReport(input({ workspaces: [Bt, C], ledger: [entry("ws-B", "income", 500), entry("ws-C", "income", 500)] }));
    expect(r.rows[0]).toMatchObject({ revenueTarget: 2000, targetPct: 25 });
    expect(r.rows[1]).toMatchObject({ revenueTarget: null, targetPct: null });
  });
  it("only reports workspaces it was given (isolation is by input)", () => {
    const r = buildExecutiveReport(input({ workspaces: [B], ledger: [entry("ws-C", "income", 777)] }));
    expect(r.rows).toHaveLength(1);
    expect(r.totals!.income).toBe(0);
  });
});
