# 04 · AI memory architecture (design — built in Phase 3)

## Record

| Column | Notes |
|---|---|
| category | owner_preference, client_preference, brand_guideline, design_reference, approved_content, rejected_content, editing_preference, workflow_preference, project_history, business_rule |
| workspace_id, brand_id, client_id | scope; RLS identical to other workspace tables |
| content | text / jsonb |
| source | `owner_statement`, `approval`, `rejection`, `agent_inference`, `import` + reference id |
| confidence | 0–1 |
| approval_status | `proposed` → `approved` / `rejected` / `retired` |
| created_at, updated_at | |

## Rules

1. Agents only **read** memories in their scope: a brand-scoped query always filters `brand_id`; there is no cross-brand search.
2. Generated output is **not** a preference. Only owner statements ("I like this style") and explicit approvals create `approved` memories; agent inferences start as `proposed`.
3. The owner can list, edit and delete every memory (Knowledge & Memory page); deletion is real, logged in `activity_log`.
4. Brand identity already lives in `brands` (Phase 1). Memory adds history and feedback, it does not duplicate guidelines.


## Implementation status (Phase 3)
Table `memories` with 10 categories; only `approved` memories reach prompts, scoped to the workspace plus the chosen brand. Approving/rejecting a brand post writes an approved/rejected_content memory. Agent-inferred memories must be `proposed` (enforced by RLS).
