import { describe, expect, it } from "vitest";
import { computeTaxes, monthlyRecurringIncome, summarizeLedger } from "@/lib/finance";
import type { LedgerEntry, RecurringItem } from "@/lib/types";

const base: LedgerEntry = {
  id: "1", workspace_id: "A", entry_type: "income", status: "settled", category: "retainer", description: "x",
  client_id: null, gross_amount: 0, vat_amount: 0, wht_amount: 0, net_amount: 0, document_date: "2026-12-01",
  due_date: null, settled_date: "2026-12-01", income_class: null, is_provisional: false, is_demo: false,
};
const e = (o: Partial<LedgerEntry>): LedgerEntry => {
  const r = { ...base, ...o };
  return { ...r, net_amount: r.gross_amount + r.vat_amount - r.wht_amount };
};
const dec = { start: "2026-12-01", end: "2026-12-31" };

describe("summarizeLedger", () => {
  it("separates documented income, received cash, WHT and expenses", () => {
    const s = summarizeLedger([
      e({ gross_amount: 15000, wht_amount: 450 }),
      e({ entry_type: "expense", gross_amount: 790 }),
      e({ status: "expected", gross_amount: 5000, wht_amount: 150, settled_date: null, due_date: "2026-12-20" }),
    ], dec, "2026-12-07");
    expect(s).toMatchObject({ income: 20000, expenses: 790, net: 19210, received: 14550, whtWithheld: 600, outstanding: 4850, overdueReceivables: 0 });
  });

  it("ignores cancelled entries and flags overdue receivables", () => {
    const s = summarizeLedger([
      e({ status: "cancelled", gross_amount: 99999 }),
      e({ status: "expected", gross_amount: 1000, settled_date: null, due_date: "2026-11-30", document_date: "2026-11-01" }),
    ], dec, "2026-12-07");
    expect(s.income).toBe(0);
    expect(s.outstanding).toBe(1000);
    expect(s.overdueReceivables).toBe(1000);
  });

  it("counts cash received this month for income documented last month", () => {
    const s = summarizeLedger([e({ gross_amount: 3000, document_date: "2026-11-25", settled_date: "2026-12-02" })], dec, "2026-12-07");
    expect(s.income).toBe(0);
    expect(s.received).toBe(3000);
  });

  it("returns zeros for no data (never fabricates)", () => {
    expect(Object.values(summarizeLedger([], dec, "2026-12-07")).every((v) => v === 0)).toBe(true);
  });
});

describe("monthlyRecurringIncome", () => {
  const item = (o: Partial<RecurringItem>): RecurringItem => ({
    id: "r", workspace_id: "C", entry_type: "income", description: "headman", amount: 10000, wht_rate: null,
    is_provisional: true, is_active: true, starts_on: "2026-01-01", ends_on: null, ...o,
  });
  it("sums active income and reports the provisional share", () => {
    expect(monthlyRecurringIncome([item({}), item({ is_provisional: false, amount: 12000 }), item({ entry_type: "expense" }), item({ is_active: false })], "2026-12-07"))
      .toEqual({ total: 22000, provisional: 10000 });
  });
  it("respects start and end dates", () => {
    expect(monthlyRecurringIncome([item({ starts_on: "2027-01-01" }), item({ ends_on: "2026-11-30" })], "2026-12-07").total).toBe(0);
  });
});

describe("computeTaxes", () => {
  it("applies VAT 7% and WHT 3% on the pre-VAT amount", () => {
    expect(computeTaxes(10000, { vatRate: 7, whtRate: 3 })).toEqual({ gross: 10000, vat: 700, wht: 300, net: 10400 });
  });
  it("rounds to satang", () => {
    expect(computeTaxes(333.33, { vatRate: 7 }).vat).toBe(23.33);
  });
});
