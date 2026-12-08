import { getAppContext } from "@/lib/context";
import { agentName } from "@/lib/agents/registry";
import { levelOf, type BudgetLevel } from "@/lib/ai/budget";
import { byMonth, loadBudget, readUsage } from "@/lib/ai/ledger";
import { dateTime } from "@/lib/format";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Card, Empty, PageHeader, Stat } from "@/components/ui";
import { saveBudget } from "./actions";

export const metadata = { title: "AI Budget" };

const thb2 = (n: number) => `${n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} THB`;
const levelText: Record<BudgetLevel, { tone: "ok" | "warn" | "bad"; text: string }> = {
  ok: { tone: "ok", text: "Within budget" },
  warn: { tone: "warn", text: "Warning — 70% or more used" },
  restricted: { tone: "warn", text: "Restricted — only essential AI requests" },
  stopped: { tone: "bad", text: "Stopped — no new AI requests" },
};

export default async function BudgetPage() {
  const { supabase, org, workspaces, isOwner } = await getAppContext();
  const { settings: s, rows, spend, saved, unreadable } = await loadBudget(supabase, org.id);
  const level = levelOf(s, spend.month);
  const sixMonthsAgo = new Date(Date.now() - 186 * 86_400_000).toISOString();
  const past = await readUsage(supabase, org.id, sixMonthsAgo);
  const history = byMonth(past.rows).slice(0, 6);
  const pct = Math.min(100, (spend.month / s.monthly) * 100);
  const left = Math.max(0, s.monthly - spend.month);
  const wsName = new Map(workspaces.map((w) => [w.id, `${w.code} · ${w.name}`]));

  const group = <K extends string>(key: (r: (typeof rows)[number]) => K) => {
    const m = new Map<K, { cost: number; n: number; inTok: number; outTok: number }>();
    for (const r of rows) {
      const k = key(r); const g = m.get(k) ?? { cost: 0, n: 0, inTok: 0, outTok: 0 };
      g.cost += Number(r.cost_thb); g.n += 1; g.inTok += r.input_tokens; g.outTok += r.output_tokens; m.set(k, g);
    }
    return [...m.entries()].sort((a, b) => b[1].cost - a[1].cost);
  };
  const byWs = group((r) => r.workspace_id ?? "—");
  const byAgent = group((r) => r.agent_key ?? "—");
  const totalIn = rows.reduce((n, r) => n + r.input_tokens, 0);
  const totalOut = rows.reduce((n, r) => n + r.output_tokens, 0);
  const estimated = rows.filter((r) => !r.usage_reported).length;
  const bar = level === "stopped" ? "bg-bad" : level === "ok" ? "bg-lav-400" : "bg-warn";

  return (
    <>
      <PageHeader title="AI Budget" subtitle="Hard limits for AI spending. Routine tracking (tasks, dashboards, reminders) never calls the AI and costs nothing." />
      {unreadable && <p className="mb-4 rounded-lg border border-bad/40 bg-bad/10 p-3 text-sm text-bad">The usage ledger could not be read, so AI is paused. Apply the latest database update (supabase/migrations/20261210000100_ai_budget.sql).</p>}
      {!saved && <p className="mb-4 rounded-lg border border-ink-700 p-3 text-sm text-fog-300">Using the default limits below. {isOwner ? "Save the form to make them yours." : "Only the owner can change them."}</p>}

      <Card className="mb-6" title="This month" action={<Badge tone={levelText[level].tone}>{levelText[level].text}</Badge>}>
        <p className="text-2xl font-semibold tabular-nums">{thb2(spend.month)} <span className="text-sm font-normal text-fog-400">of {thb2(s.monthly)} normal budget</span></p>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-ink-800" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full ${bar}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-xs text-fog-400">
          Warning at {s.warnPct}% · non-essential requests stop at {s.restrictPct}% · everything stops at 100% · {thb2(s.reserve)} reserve is never spent by the app.
          Costs are estimates from provider-reported tokens at the prices and exchange rate below — the Anthropic Console is the source of truth.
        </p>
      </Card>

      <div className="mb-3 grid grid-cols-3 gap-3">
        <Stat label="Monthly budget (total)" value={thb2(s.monthly + s.reserve)} />
        <Stat label="Normal operating" value={thb2(s.monthly)} />
        <Stat label="Reserve" value={thb2(s.reserve)} hint="never spent by the app" />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Remaining (normal budget)" value={thb2(left)} tone={level === "ok" ? "default" : "warn"} />
        <Stat label="Today" value={thb2(spend.today)} hint={`${spend.requestsToday} / ${s.maxRequestsPerDay} requests${s.daily !== null ? ` · limit ${thb2(s.daily)}` : ""}`} />
        <Stat label="Tokens this month" value={(totalIn + totalOut).toLocaleString("en-US")} hint={`in ${totalIn.toLocaleString("en-US")} · out ${totalOut.toLocaleString("en-US")}`} />
        <Stat label="Requests this month" value={rows.length} hint={rows.length ? `avg ${thb2(spend.month / rows.length)} each${estimated ? ` · ${estimated} estimated` : ""}` : "none yet"} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="Allowances">
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between"><span>General AI (Haiku)</span><span className="tabular-nums">{thb2(spend.monthByTier.light)} / {thb2(s.general)}</span></li>
            <li className="flex justify-between"><span>Advanced AI (Sonnet)</span><span className="tabular-nums">{thb2(spend.monthByTier.advanced)} / {thb2(s.advanced)}</span></li>
            <li className="flex justify-between text-fog-400"><span>Emergency reserve (not spent by the app)</span><span className="tabular-nums">{thb2(s.reserve)}</span></li>
          </ul>
        </Card>
        <Card title="Cost by workspace">
          {byWs.length === 0 ? <Empty>No AI usage yet this month.</Empty> : (
            <ul className="divide-y divide-ink-800 text-sm">{byWs.map(([id, g]) => (
              <li key={id} className="flex justify-between py-2"><span className="truncate">{wsName.get(id) ?? id}</span><span className="tabular-nums">{thb2(g.cost)} <span className="text-xs text-fog-400">· {g.n} req</span></span></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Cost by agent">
          {byAgent.length === 0 ? <Empty>No AI usage yet this month.</Empty> : (
            <ul className="divide-y divide-ink-800 text-sm">{byAgent.map(([k, g]) => (
              <li key={k} className="flex justify-between py-2"><span className="truncate">{agentName(k)}</span><span className="tabular-nums">{thb2(g.cost)} <span className="text-xs text-fog-400">· {g.n} req</span></span></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Monthly history">
          {history.length === 0 ? <Empty>No AI usage recorded yet.</Empty> : (
            <ul className="divide-y divide-ink-800 text-sm">{history.map((h) => (
              <li key={h.month} className="flex justify-between py-2"><span>{h.month}</span><span className="tabular-nums">{thb2(h.cost)} <span className="text-xs text-fog-400">· {h.requests} req</span></span></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Recent requests">
          {rows.length === 0 ? <Empty>Nothing yet.</Empty> : (
            <ul className="divide-y divide-ink-800 text-xs">{rows.slice(0, 12).map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-x-3 py-2">
                <span>{agentName(r.agent_key ?? "")} · {r.model}</span>
                <span className="tabular-nums text-fog-300">{r.input_tokens}→{r.output_tokens} tok · {thb2(Number(r.cost_thb))} · {dateTime(r.created_at)}{r.usage_reported ? "" : " (est.)"}</span>
              </li>
            ))}</ul>
          )}
        </Card>
      </div>

      <Card className="mt-6" title="Budget settings" action={!isOwner && <Badge>owner only</Badge>}>
        <ActionForm action={saveBudget} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field name="monthly_budget_thb" label="Normal monthly budget (THB)" type="number" step="0.01" defaultValue={s.monthly} required />
          <Field name="general_budget_thb" label="General AI allowance (THB)" type="number" step="0.01" defaultValue={s.general} required />
          <Field name="advanced_budget_thb" label="Advanced AI allowance (THB)" type="number" step="0.01" defaultValue={s.advanced} required />
          <Field name="reserve_thb" label="Emergency reserve (THB)" type="number" step="0.01" defaultValue={s.reserve} required hint="Information only" />
          <Field name="daily_budget_thb" label="Daily limit (THB)" type="number" step="0.01" defaultValue={s.daily ?? ""} hint="Empty = no daily limit" />
          <Field name="max_requests_per_day" label="Max AI requests per day" type="number" defaultValue={s.maxRequestsPerDay} required />
          <Field name="max_agent_depth" label="Max agent depth" type="number" defaultValue={s.maxDepth} required hint="2 = CEO → specialist" />
          <Field name="usd_thb" label="Exchange rate (THB per USD)" type="number" step="0.01" defaultValue={s.usdThb} required hint="Update from your bank or the Console" />
          <Field name="price_light_in_usd" label="Haiku input (USD / M tokens)" type="number" step="0.0001" defaultValue={s.prices.light.in} required />
          <Field name="price_light_out_usd" label="Haiku output (USD / M tokens)" type="number" step="0.0001" defaultValue={s.prices.light.out} required />
          <Field name="price_adv_in_usd" label="Sonnet input (USD / M tokens)" type="number" step="0.0001" defaultValue={s.prices.advanced.in} required />
          <Field name="price_adv_out_usd" label="Sonnet output (USD / M tokens)" type="number" step="0.0001" defaultValue={s.prices.advanced.out} required />
          <Field name="warn_pct" label="Warn at (%)" type="number" defaultValue={s.warnPct} required />
          <Field name="restrict_pct" label="Restrict non-essential at (%)" type="number" defaultValue={s.restrictPct} required />
          <div className="flex items-end sm:col-span-2 lg:col-span-2">{isOwner ? <SubmitButton>Save budget</SubmitButton> : <p className="text-sm text-fog-400">Only the owner can change these.</p>}</div>
        </ActionForm>
        <p className="mt-3 text-xs text-fog-400">The limit here is a second line of defence. Also set a spending limit in the Anthropic Console (Settings → Limits) so the provider stops charging even if this app fails.</p>
      </Card>
    </>
  );
}
