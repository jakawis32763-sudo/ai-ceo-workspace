# 05 · API integrations

Status today: **Supabase and signed inbound webhooks are integrated** (see 15-production-readiness.md); Anthropic is used through the budget guard. Every other integration below is planned, and its UI says "not connected" (Settings → Integrations).

## Principles

* Official APIs or approved third-party services only. No scraping, no unofficial endpoints.
* A post counts as published only when the platform returns success and an object id; the id is stored with the attempt.
* Where an API cannot do something (e.g. some story/reel types, personal-profile posting), the app produces a **manual publishing pack** (media + caption + checklist) and the owner marks it done.
* All tokens are stored server-side (encrypted column or Supabase Vault), refreshed by server jobs, never sent to the browser.

## Planned adapters

| Adapter | Phase | Notes |
|---|---|---|
| `ai/anthropic`, `ai/openai` | 3 | Same `generate({system, messages, tools, schema})` interface; model chosen per agent in settings |
| Google Calendar | 2 | OAuth; two-way sync of events; changes to important events proposed, not applied silently |
| Meta Graph API | 5 | Facebook Pages + Instagram Business/Creator accounts; requires Meta app review for publishing permissions |
| TikTok Content Posting API | 5 | Unaudited apps can only post privately — public posting requires TikTok's audit |
| YouTube Data API | 5 | Uploads count against quota |
| LINE Messaging API | 5 | Broadcast / narrowcast to OA followers (paid message quotas apply) |
| Threads, X, LinkedIn, Pinterest | 5 | Each needs its own developer app; capability matrix stored per platform |
| Bambu Studio, ZBrush, Blender | 6 | File-based: import STL/OBJ/3MF, read slicer estimates from exported project/G-code metadata where available; otherwise manual entry |
| Accounting export | 4 | CSV/XLSX per workspace and period for the external accounting firm |
