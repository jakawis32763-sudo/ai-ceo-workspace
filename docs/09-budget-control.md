# 09 — AI budget control

Goal: the AI may never spend more than the owner's budget. Plan: **300 THB/month** =
**250 THB normal limit** (150 general + 100 advanced) + **50 THB reserve that the app never spends**.

## How it works

Every AI call goes through one function, `guardedComplete()` (`src/lib/ai/usage.ts`):

1. load the owner's limits and this month's ledger (`ai_usage`)
2. estimate the worst-case cost (whole prompt + maximum answer)
3. apply the rules in `src/lib/ai/budget.ts` — if any rule blocks, **nothing is sent**
4. call Anthropic with the model for the tier (Haiku default, Sonnet for advanced agents)
5. record the provider-reported tokens and the THB cost with `record_ai_usage()`

| Rule | Behaviour |
|---|---|
| 1 | Projected cost would pass the remaining budget → not sent |
| 2 | 70 % used → warning on the AI Budget page and dashboard |
| 3 | 85 % used → non-essential requests (plain chat) stop; plans and approved tasks continue |
| 4 | 100 % of the normal budget → every new AI request stops |
| 5–6 | Only the owner can change the budget (database policy); nothing raises it automatically |
| 7 | Agent depth limit (CEO → specialist = 2), tasks never create tasks, identical request within 2 minutes is blocked, daily request cap |
| 8 | Tokens come from the provider's `usage`; if missing, an estimate is stored and flagged "est." |

Also: general (150) and advanced (100) allowances, optional daily THB limit.

Also: empty or timed-out answers are recorded (the provider may still charge them), AI pauses if the limits cannot be read
or a cost cannot be saved, and Claude 5.5 models run at low effort to limit billed thinking tokens.

## Costs without AI

Dashboards, task status, overdue checks, counts and reminders are plain database queries.
A test fails if any routine page imports the AI code.

## Prices and exchange rate

Prices (USD per million tokens) and the THB rate are **settings**, not code. Defaults were taken from
Anthropic's public pricing page on 2026-12-08 (Haiku 5.5: $0.10 in / $0.50 out; Sonnet 5.5: $2 in / $10 out)
and an assumed rate of 36 THB/USD. **Verify both** and edit them on the AI Budget page.
Cost shown in the app is an estimate; the Anthropic Console is the source of truth.

## Provider-side limit (do this too)

The app limit is a second line of defence. In the Anthropic Console set a monthly spend limit of about
250 THB in USD (Settings → Limits) so the provider stops charging even if this app fails.
Prepaid credit is another natural cap.

## Known limits

- Two requests sent at the same instant can overshoot by about one request's cost.
- Only Anthropic is budget-controlled; with just `OPENAI_API_KEY` set, AI stays off.
