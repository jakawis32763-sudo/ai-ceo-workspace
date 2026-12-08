# 03 · AI agent architecture (design — built in Phase 3)

Nothing in this document runs yet. It fixes the contracts so Phase 3 can be built without reshaping Phase 1 data.

## Components

```
UI (chat, Approval Center, agent pages)
        │
Orchestrator (server only)
  ├─ Agent registry        role, permissions, tools, memory scope, I/O schemas, approval rules
  ├─ Planner               breaks a request into agent_tasks (DAG), deduplicates by (goal hash, entity)
  ├─ Executor              runs one agent_task; provider adapter → tool calls → structured result
  ├─ Policy engine         autonomy level × action class → allow / require approval / deny
  └─ Provider adapters     anthropic.ts, openai.ts (same interface; keys from serverEnv())
        │
Supabase: agents, agent_tasks, agent_runs, approval_requests, memories, activity_log
```

## Agent record

| Field | Example |
|---|---|
| key | `content_creation` |
| role / responsibilities | text |
| workspaces | which workspaces it may touch (e.g. not `C` for creative agents) |
| tools | `tasks.create_draft`, `brands.read`, `captions.generate` … |
| memory_scope | `brand` / `workspace` / `owner` |
| input_schema / output_schema | JSON Schema (zod) |
| approval | action classes that always need the owner |

The 23 agents from the brief map to groups: Management (5), Creative (5), Social (4), Finance (4), 3D (4), Administrative (1).
Finance/Tax agents **prepare** records; they never certify tax treatment or file returns.

## Task states

`queued → running → needs_approval → approved | rejected → succeeded | failed | cancelled`
Every transition writes `activity_log` with `actor_kind = 'agent'`.

## Example chains

* Campaign: Creative Director → Content → Graphic → Video Editor → Social Manager → **Approval** → Publishing → Analytics
* Art toy: 3D Creative → 3D Modeling Assistant → Production Manager → Cost Calculator → Quotation (**Approval before sending**) → Project Manager

## Autonomy levels

| Level | Behaviour |
|---|---|
| 1 | answer commands |
| 2 | analyse and recommend |
| 3 | plan and delegate (draft tasks only) |
| 4 | execute owner-approved workflows |
| 5 | proactive monitoring + authorised routine tasks |

Always require approval regardless of level: public posting (until an auto-publish policy is enabled per account), sending quotations/invoices, payments, deleting important records, tax submissions, sensitive citizen data, legally consequential actions.


## Implementation status (Phase 3)
Built: registry (23 agents, `src/lib/agents/registry.ts`), autonomy levels 1–4 (`policy.ts`), orchestrator planning and sequential task execution (`service.ts`), chat, Approval Center, owner-controlled memory. Deviations: audit `actor_kind` is `user` (agents run on the owner's session); agents do not write memories on their own yet; level 5 (proactive) is Phase 8. Approval class always comes from the registry, never from the model. Not yet exercised against a real AI provider (unit tests use a fake fetch).
