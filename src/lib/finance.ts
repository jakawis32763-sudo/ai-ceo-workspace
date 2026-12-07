import type { LedgerEntry, RecurringItem } from "./types";

export interface LedgerSummary {
  income: number;          // gross income documented in period (excl. cancelled)
  expenses: number;        // gross expenses documented in period (excl. cancelled)
  net: number;             // income − expenses (management view, pre-tax)
  received: number;        // net cash actually received in period (settled income)
  whtWithheld: number;     // withholding tax deducted by customers in period
  vatCollected: number;
  outstanding: number;     // expected income not yet settled (any date)
  overdueReceivables: number;
  provisionalCount: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Summarise ledger entries for ONE scope. Callers decide the scope; formal
 * accounting reports must pass entries from a single workspace only.
 */
export function summarizeLedger(entries: LedgerEntry[], period: { start: string; end: string }, today: string): LedgerSummary {
  const s: LedgerSummary = { income: 0, expenses: 0, net: 0, received: 0, whtWithheld: 0, vatCollected: 0, outstanding: 0, overdueReceivables: 0, provisionalCount: 0 };
  for (const e of entries) {
    if (e.status === "cancelled") continue;
    const gross = Number(e.gross_amount);
    const inPeriod = e.document_date >= period.start && e.document_date <= period.end;
    if (e.is_provisional) s.provisionalCount++;
    if (e.entry_type === "income") {
      if (inPeriod) {
        s.income += gross;
        s.whtWithheld += Number(e.wht_amount);
        s.vatCollected += Number(e.vat_amount);
      }
      if (e.status === "settled" && e.settled_date && e.settled_date >= period.start && e.settled_date <= period.end) {
        s.received += Number(e.net_amount);
      }
      if (e.status === "expected") {
        s.outstanding += Number(e.net_amount);
        if (e.due_date && e.due_date < today) s.overdueReceivables += Number(e.net_amount);
      }
    } else if (inPeriod) {
      s.expenses += gross;
    }
  }
  s.net = s.income - s.expenses;
  (Object.keys(s) as (keyof LedgerSummary)[]).forEach((k) => (s[k] = r2(s[k])));
  return s;
}

/** Monthly recurring income from active templates valid on `today`. */
export function monthlyRecurringIncome(items: RecurringItem[], today: string): { total: number; provisional: number } {
  let total = 0, provisional = 0;
  for (const i of items) {
    if (!i.is_active || i.entry_type !== "income") continue;
    if (i.starts_on > today || (i.ends_on && i.ends_on < today)) continue;
    total += Number(i.amount);
    if (i.is_provisional) provisional += Number(i.amount);
  }
  return { total: r2(total), provisional: r2(provisional) };
}

/** VAT and withholding helpers. Rates are inputs — never hard-coded tax advice. */
export function computeTaxes(gross: number, opts: { vatRate?: number; whtRate?: number }) {
  const vat = r2(gross * ((opts.vatRate ?? 0) / 100));
  const wht = r2(gross * ((opts.whtRate ?? 0) / 100));
  return { gross: r2(gross), vat, wht, net: r2(gross + vat - wht) };
}
