import { getAppContext, hideDemo } from "@/lib/context";
import { money, monthRange, shortDate, todayISO } from "@/lib/format";
import { monthlyRecurringIncome, summarizeLedger } from "@/lib/finance";
import { entryStatusLabel } from "@/lib/labels";
import type { Client, LedgerEntry, RecurringItem } from "@/lib/types";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, DemoTag, Empty, ErrorNote, PageHeader, Stat, WsTag } from "@/components/ui";
import { cancelEntry, createEntry, settleEntry } from "./actions";
import { LedgerAmounts } from "./amounts";

export const metadata = { title: "Finance" };

const CATEGORIES = ["retainer", "project", "sponsorship", "salary_allowance", "sales", "materials", "software", "equipment", "travel", "platform_fee", "subcontract", "utilities", "other"];

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ m?: string; from?: string }> }) {
  const sp = await searchParams;
  const { supabase, scopeIds, workspaces, scopedWorkspace, wsById, demoMode } = await getAppContext();
  const today = todayISO();
  const monthIso = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? `${sp.m}-01` : today;
  const month = monthRange(monthIso);
  const nd = <Q,>(q: Q) => hideDemo(q, demoMode);

  const [er, openr, rr, cr] = await Promise.all([
    nd(supabase.from("ledger_entries").select("*").in("workspace_id", scopeIds)
      .gte("document_date", month.start).lte("document_date", month.end)).order("document_date", { ascending: false }),
    nd(supabase.from("ledger_entries").select("*").in("workspace_id", scopeIds).eq("status", "expected")).order("due_date", { ascending: true, nullsFirst: false }),
    nd(supabase.from("recurring_items").select("*").in("workspace_id", scopeIds)).order("created_at"),
    nd(supabase.from("clients").select("id,name,workspace_id").in("workspace_id", scopeIds)).order("name"),
  ]);
  const err = [er, openr, rr, cr].find((r) => r.error)?.error;
  const entries = (er.data ?? []) as LedgerEntry[];
  const open = (openr.data ?? []) as LedgerEntry[];
  const recurring = (rr.data ?? []) as RecurringItem[];
  const clients = (cr.data ?? []) as Pick<Client, "id" | "name" | "workspace_id">[];
  const s = summarizeLedger([...entries, ...open.filter((o) => !entries.some((e) => e.id === o.id))], month, today);
  const mrr = monthlyRecurringIncome(recurring, today);
  const prefill = sp.from ? recurring.find((r) => r.id === sp.from) : undefined;

  const [y, m] = month.start.split("-").map(Number);
  const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`;
  const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}`;
  const monthLabel = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month.start + "T00:00:00Z"));

  return (
    <>
      <PageHeader
        title="Finance"
        subtitle={<>Separate ledger per workspace. {scopedWorkspace ? `Showing ${scopedWorkspace.code} · ${scopedWorkspace.name}.` : "Showing all workspaces side by side — each row stays in its own ledger."}</>}
        actions={<><a className="btn-ghost" href={`/finance?m=${prev}`}>←</a><span className="btn-ghost pointer-events-none">{monthLabel}</span><a className="btn-ghost" href={`/finance?m=${next}`}>→</a></>}
      />
      {err && <div className="mb-4"><ErrorNote>{err.message}</ErrorNote></div>}
      {!scopedWorkspace && (
        <p className="mb-4 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-xs text-fog-400">
          Totals below are a <b className="text-fog-300">management summary</b> across workspaces. Choose one workspace in the top bar for figures that belong to a single set of books.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Income (documented)" value={money(s.income)} hint={`VAT ${money(s.vatCollected)}`} />
        <Stat label="Received (net cash)" value={money(s.received)} hint={`WHT withheld ${money(s.whtWithheld)}`} tone="ok" />
        <Stat label="Expenses" value={money(s.expenses)} />
        <Stat label="Outstanding receivables" value={money(s.outstanding)} hint={s.overdueReceivables ? `${money(s.overdueReceivables)} overdue` : "none overdue"} tone={s.overdueReceivables ? "warn" : "default"} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-4">
          {open.length > 0 && (
            <Card title={`Awaiting payment (${open.length})`}>
              <ul className="divide-y divide-ink-800">
                {open.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                    <WsTag code={wsById.get(e.workspace_id)?.code ?? "?"} />
                    <div className="min-w-0 flex-1 basis-40"><p className="truncate text-sm">{e.description} {e.is_demo && <DemoTag />}</p>
                      <p className="text-xs text-fog-400">{e.entry_type === "income" ? "Receivable" : "Payable"} · due {shortDate(e.due_date)}{e.due_date && e.due_date < today ? <span className="text-bad"> · overdue</span> : null}</p></div>
                    <span className="text-sm tabular-nums">{money(e.net_amount)}</span>
                    <form action={settleEntry} className="flex items-center gap-1">
                      <input type="hidden" name="id" value={e.id} />
                      <input type="date" name="settled_date" defaultValue={today} aria-label="Settled date" className="rounded-md border border-ink-700 bg-ink-850 px-1.5 py-1 text-xs" />
                      <SubmitButton variant="ghost">Mark {e.entry_type === "income" ? "received" : "paid"}</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title={`Ledger · ${monthLabel} (${entries.length})`}>
            {entries.length === 0 ? <Empty>No entries documented this month.</Empty> : (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b border-ink-800">
                    <th className="table-head px-1 py-2">Date</th><th className="table-head px-1 py-2">Description</th>
                    <th className="table-head px-1 py-2 text-right">Gross</th><th className="table-head px-1 py-2 text-right">VAT</th>
                    <th className="table-head px-1 py-2 text-right">WHT</th><th className="table-head px-1 py-2 text-right">Net</th><th className="table-head px-1 py-2">Status</th><th />
                  </tr></thead>
                  <tbody className="tabular-nums">
                    {entries.map((e) => (
                      <tr key={e.id} className={`border-b border-ink-800/60 last:border-0 ${e.status === "cancelled" ? "opacity-50" : ""}`}>
                        <td className="whitespace-nowrap px-1 py-2 text-fog-400">{shortDate(e.document_date)}</td>
                        <td className="px-1 py-2"><span className="flex items-center gap-2"><WsTag code={wsById.get(e.workspace_id)?.code ?? "?"} />
                          <span className={e.entry_type === "income" ? "text-ok" : "text-fog-300"}>{e.entry_type === "income" ? "+" : "−"}</span>
                          <span className="truncate">{e.description}</span>{e.is_demo && <DemoTag />}{e.is_provisional && <Badge tone="warn">provisional</Badge>}</span>
                          <span className="ml-7 text-[11px] text-fog-400">{e.category}{e.income_class ? ` · ${e.income_class}` : ""}</span></td>
                        <td className="px-1 py-2 text-right">{money(e.gross_amount)}</td>
                        <td className="px-1 py-2 text-right text-fog-400">{Number(e.vat_amount) ? money(e.vat_amount) : "—"}</td>
                        <td className="px-1 py-2 text-right text-fog-400">{Number(e.wht_amount) ? money(e.wht_amount) : "—"}</td>
                        <td className="px-1 py-2 text-right">{money(e.net_amount)}</td>
                        <td className="px-1 py-2"><Badge tone={e.status === "settled" ? "ok" : e.status === "expected" ? "lav" : "default"}>{entryStatusLabel[e.status]}</Badge></td>
                        <td className="px-1 py-2 text-right">{e.status !== "cancelled" && (
                          <form action={cancelEntry}><input type="hidden" name="id" value={e.id} />
                            <button className="text-[11px] text-fog-400 hover:text-bad" title="Cancel (kept for audit)">Cancel</button></form>)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Recurring items" action={<span className="text-xs text-fog-400">{money(mrr.total)} / month income</span>}>
            {recurring.length === 0 ? <Empty>No recurring items.</Empty> : (
              <ul className="divide-y divide-ink-800">
                {recurring.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <WsTag code={wsById.get(r.workspace_id)?.code ?? "?"} />
                    <div className="min-w-0 flex-1 basis-40"><p className="truncate text-sm">{r.description}</p>
                      <p className="text-xs text-fog-400">{r.entry_type} · {r.is_active ? "active" : "paused"}{r.is_provisional && <span className="text-warn"> · provisional</span>}</p></div>
                    <span className="text-sm tabular-nums">{money(r.amount)}</span>
                    <a href={`/finance?from=${r.id}#new-entry`} className="btn-ghost text-xs">Record actual</a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card title={prefill ? `Record: ${prefill.description}` : "New ledger entry"}>
          <div id="new-entry" className="scroll-mt-20">
            <ActionForm action={createEntry} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
              {prefill && <input type="hidden" name="$recurring_item_id" value={prefill.id} />}
              <Field name="workspace_id" label="Ledger (workspace)" required defaultValue={prefill?.workspace_id ?? scopedWorkspace?.id ?? workspaces[0]?.id}
                options={workspaces.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} className="sm:col-span-2" />
              <Field name="entry_type" label="Type" defaultValue={prefill?.entry_type ?? "income"} options={[{ value: "income", label: "Income" }, { value: "expense", label: "Expense" }]} />
              <Field name="status" label="Status" defaultValue="expected" options={[{ value: "expected", label: "Expected (not yet paid)" }, { value: "settled", label: "Settled (paid/received)" }]} />
              <Field name="description" label="Description" required defaultValue={prefill?.description} className="sm:col-span-2" />
              <Field name="category" label="Category" defaultValue={prefill ? "salary_allowance" : "project"} options={CATEGORIES.map((c) => ({ value: c, label: c.replace("_", " ") }))} />
              <Field name="client_id" label="Client" options={[{ value: "", label: "—" }, ...clients.map((c) => ({ value: c.id, label: `${wsById.get(c.workspace_id)?.code} · ${c.name}` }))]} />
              <LedgerAmounts defaultGross={prefill ? Number(prefill.amount) : undefined} />
              <Field name="document_date" label="Document date" type="date" required defaultValue={today} />
              <Field name="due_date" label="Due date" type="date" />
              <Field name="settled_date" label="Settled date" type="date" hint="Required when status is Settled" />
              <Field name="income_class" label="Income class (optional)" placeholder="e.g. 40(2), 40(8)" hint="Leave empty until confirmed — never auto-classified" />
              <div className="sm:col-span-2"><SubmitButton>Record entry</SubmitButton></div>
            </ActionForm>
          </div>
        </Card>
      </div>
    </>
  );
}
