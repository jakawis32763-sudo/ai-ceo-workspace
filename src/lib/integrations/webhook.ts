import { verifySignature } from "../security/signature";
import { endpointSecret, hasUsableMasterSecret } from "../security/secrets";
import { clientKey, type LimitResult } from "../security/limiter";

export const MAX_BODY_BYTES = 64 * 1024;
export const IP_LIMIT = { limit: 60, windowSeconds: 60 };
export const ENDPOINT_LIMIT = { limit: 120, windowSeconds: 60 };
const EVENT_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Outcome = "accepted" | "duplicate" | "rejected_signature" | "rejected_stale" | "rejected_payload" | "rejected_rate" | "rejected_inactive" | "error";
export type EndpointRow = { id: string; workspace_id: string; workflow_id: string; status: string; secret_version: number; workflow_active: boolean };

export type WebhookDeps = {
  masterSecret: string | null | undefined;
  nowSeconds: () => number;
  limit: (bucket: string, limit: number, windowSeconds: number) => Promise<LimitResult>;
  getEndpoint: (id: string) => Promise<EndpointRow | null>;
  enqueue: (a: { workflowId: string; endpointId: string; key: string; input: Record<string, unknown> }) => Promise<{ executionId: string; created: boolean }>;
  record: (a: { endpointId: string; outcome: Outcome; eventId: string | null; detail: string | null; bytes: number; executionId: string | null }) => Promise<void>;
};
export type WebhookResult = { status: number; body: Record<string, unknown>; headers?: Record<string, string>; executionId?: string; created?: boolean };

const reply = (status: number, error: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>): WebhookResult => ({ status, body: { ok: false, error, ...extra }, headers });

/**
 * The whole webhook decision, free of HTTP and database details so every branch is testable.
 * Unknown endpoint, revoked endpoint and wrong signature all answer the same 401, so ids cannot be probed.
 */
export async function processWebhook(d: WebhookDeps, req: { endpointId: string; headers: Headers; rawBody: string }): Promise<WebhookResult> {
  if (!hasUsableMasterSecret(d.masterSecret)) return reply(503, "not_configured");
  const bytes = Buffer.byteLength(req.rawBody);

  const ip = await d.limit(`wh:ip:${clientKey(req.headers)}`, IP_LIMIT.limit, IP_LIMIT.windowSeconds);
  if ("error" in ip) return reply(503, "unavailable");
  if (!ip.allowed) return reply(429, "rate_limited", {}, { "Retry-After": String(ip.retryAfterSeconds) });

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES || bytes > MAX_BODY_BYTES) return reply(413, "payload_too_large");
  if (!UUID.test(req.endpointId)) return reply(401, "unauthorized");

  const ep = await d.getEndpoint(req.endpointId);
  if (!ep || ep.status !== "active") return reply(401, "unauthorized");
  const rec = (outcome: Outcome, eventId: string | null, detail: string | null, executionId: string | null = null) =>
    d.record({ endpointId: ep.id, outcome, eventId, detail, bytes, executionId }).catch(() => undefined);

  const v = verifySignature({
    secret: endpointSecret(d.masterSecret, ep.id, ep.secret_version),
    timestamp: req.headers.get("x-timestamp"), signature: req.headers.get("x-signature"), rawBody: req.rawBody, nowSeconds: d.nowSeconds(),
  });
  if (!v.ok) {
    await rec(v.reason === "stale" ? "rejected_stale" : "rejected_signature", null, v.reason);
    return reply(401, "unauthorized");
  }

  const per = await d.limit(`wh:ep:${ep.id}`, ENDPOINT_LIMIT.limit, ENDPOINT_LIMIT.windowSeconds);
  if ("error" in per) return reply(503, "unavailable");
  if (!per.allowed) { await rec("rejected_rate", null, "endpoint limit"); return reply(429, "rate_limited", {}, { "Retry-After": String(per.retryAfterSeconds) }); }

  const eventId = req.headers.get("x-event-id");
  if (!eventId || !EVENT_ID.test(eventId)) { await rec("rejected_payload", null, "missing or invalid X-Event-Id"); return reply(400, "invalid_event_id"); }
  let body: unknown;
  try { body = JSON.parse(req.rawBody); } catch { await rec("rejected_payload", eventId, "body is not JSON"); return reply(400, "invalid_json"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) { await rec("rejected_payload", eventId, "body must be a JSON object"); return reply(400, "invalid_json"); }
  if (!ep.workflow_active) { await rec("rejected_inactive", eventId, "workflow is not active"); return reply(409, "workflow_inactive"); }

  try {
    const q = await d.enqueue({ workflowId: ep.workflow_id, endpointId: ep.id, key: `webhook:${ep.id}:${eventId}`, input: { webhook: { eventId, body } } });
    await rec(q.created ? "accepted" : "duplicate", eventId, null, q.executionId);
    return { status: q.created ? 202 : 200, body: { ok: true, duplicate: !q.created, executionId: q.executionId }, executionId: q.executionId, created: q.created };
  } catch {
    await rec("error", eventId, "could not queue the workflow");
    return reply(500, "internal_error");
  }
}
