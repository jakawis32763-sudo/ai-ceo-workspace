import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { safeEqual, sign, verifySignature } from "../src/lib/security/signature";
import { endpointSecret, hasUsableMasterSecret } from "../src/lib/security/secrets";
import { redact } from "../src/lib/security/redact";
import { logEvent } from "../src/lib/security/log";
import { clientKey, rateLimit } from "../src/lib/security/limiter";
import { cspPolicy, securityHeaders } from "../src/lib/security/headers";
import { ENDPOINT_LIMIT, IP_LIMIT, MAX_BODY_BYTES, processWebhook, type EndpointRow, type Outcome, type WebhookDeps } from "../src/lib/integrations/webhook";

const MASTER = "m".repeat(40);
const EP = "11111111-1111-4111-8111-111111111111";
const NOW = 1_800_000_000;

describe("signatures", () => {
  const body = '{"a":1}', secret = "s3cret";
  const good = (ts = NOW) => ({ secret, timestamp: String(ts), signature: sign(secret, ts, body), rawBody: body, nowSeconds: NOW });
  it("accepts a correct signature", () => expect(verifySignature(good())).toEqual({ ok: true }));
  it("rejects a changed body, a wrong secret and a changed timestamp", () => {
    expect(verifySignature({ ...good(), rawBody: '{"a":2}' })).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifySignature({ ...good(), secret: "other" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifySignature({ ...good(), timestamp: String(NOW + 1) })).toEqual({ ok: false, reason: "bad_signature" });
  });
  it("rejects stale and far-future timestamps even when correctly signed (replay window)", () => {
    expect(verifySignature(good(NOW - 301))).toEqual({ ok: false, reason: "stale" });
    expect(verifySignature(good(NOW + 301))).toEqual({ ok: false, reason: "stale" });
    expect(verifySignature(good(NOW - 299)).ok).toBe(true);
  });
  it("rejects malformed headers without throwing", () => {
    for (const [timestamp, signature] of [[null, null], ["abc", "sha256=" + "0".repeat(64)], [String(NOW), "sha256=zz"], [String(NOW), "0".repeat(64)], [String(NOW), "sha256=" + "A".repeat(64)]] as const)
      expect(verifySignature({ ...good(), timestamp, signature })).toEqual({ ok: false, reason: "malformed" });
  });
  it("compares bearer secrets safely", () => { expect(safeEqual("abc", "abc")).toBe(true); expect(safeEqual("abc", "abd")).toBe(false); expect(safeEqual("abc", "abcd")).toBe(false); });
});

describe("derived endpoint secrets", () => {
  it("are deterministic, distinct per endpoint and version, and need a long master", () => {
    expect(endpointSecret(MASTER, EP, 1)).toBe(endpointSecret(MASTER, EP, 1));
    expect(endpointSecret(MASTER, EP, 1)).not.toBe(endpointSecret(MASTER, EP, 2));
    expect(endpointSecret(MASTER, EP, 1)).not.toBe(endpointSecret(MASTER, "22222222-2222-4222-8222-222222222222", 1));
    expect(endpointSecret(MASTER, EP, 1)).not.toContain(MASTER);
    expect(() => endpointSecret("short", EP, 1)).toThrow();
    expect(hasUsableMasterSecret(undefined)).toBe(false);
  });
});

describe("redaction and logging", () => {
  it("hides credential-like keys and values, recursively", () => {
    const r = redact({ user: "a", apiKey: "x", nested: { Authorization: "Bearer abc", note: "token sk-ant-abcdefghijk used", ok: 1 }, sig: "sha256=" + "a".repeat(64) }) as { apiKey: string; nested: { Authorization: string; note: string; ok: number }; sig: string; user: string };
    expect(r.apiKey).toBe("[redacted]"); expect(r.nested.Authorization).toBe("[redacted]");
    expect(r.nested.note).toContain("[redacted]"); expect(r.nested.note).not.toContain("sk-ant-abcdefghijk");
    expect(r.sig).toBe("[redacted]"); expect(r.user).toBe("a"); expect(r.nested.ok).toBe(1);
  });
  it("writes one JSON line per event with redacted fields", () => {
    const lines: string[] = [];
    logEvent("warn", "x", { password: "p", status: 401 }, (l) => lines.push(l));
    const j = JSON.parse(lines[0]);
    expect(j).toMatchObject({ level: "warn", event: "x", status: 401, password: "[redacted]" });
  });
});

describe("rate limiter", () => {
  const rpc = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) }) as never;
  it("maps the database answer and fails closed on any error", async () => {
    expect(await rateLimit(rpc([{ allowed: true, remaining: 4, retry_after_seconds: 0 }]), "b", 5, 60)).toEqual({ allowed: true, remaining: 4, retryAfterSeconds: 0 });
    expect(await rateLimit(rpc([{ allowed: false, remaining: 0, retry_after_seconds: 17 }]), "b", 5, 60)).toMatchObject({ allowed: false, retryAfterSeconds: 17 });
    expect(await rateLimit(rpc(null, { message: "x" }), "b", 5, 60)).toEqual({ error: true });
    expect(await rateLimit(rpc([]), "b", 5, 60)).toEqual({ error: true });
    expect(await rateLimit({ rpc: async () => { throw new Error("net"); } } as never, "b", 5, 60)).toEqual({ error: true });
  });
  it("keys clients by a salted hash, not the address", () => {
    const k = clientKey(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }));
    expect(k).toMatch(/^[0-9a-f]{24}$/); expect(k).not.toContain("203");
    expect(clientKey(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe(k);
  });
});

describe("security headers", () => {
  const h = (dev = false) => Object.fromEntries(securityHeaders({ supabaseUrl: "https://abc.supabase.co/rest", dev })[0].headers.map((x) => [x.key, x.value]));
  it("enforces the safe headers and keeps CSP report-only", () => {
    const p = h();
    expect(p["X-Frame-Options"]).toBe("DENY"); expect(p["X-Content-Type-Options"]).toBe("nosniff");
    expect(p["Strict-Transport-Security"]).toMatch(/max-age=31536000/);
    expect(p["Content-Security-Policy-Report-Only"]).toContain("frame-ancestors 'none'");
    expect(p["Content-Security-Policy"]).toBeUndefined();
  });
  it("allows only this project's Supabase origin and no eval in production", () => {
    const csp = cspPolicy("https://abc.supabase.co");
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co");
    expect(csp).not.toContain("unsafe-eval"); expect(cspPolicy(null, true)).toContain("unsafe-eval");
    expect(h(true)["Strict-Transport-Security"]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------- webhook decision
function harness(over: Partial<WebhookDeps> = {}, ep: Partial<EndpointRow> | null = {}) {
  const log: { outcome: Outcome; detail: string | null }[] = []; const queued: string[] = [];
  const endpoint: EndpointRow | null = ep === null ? null : { id: EP, workspace_id: "w", workflow_id: "f", status: "active", secret_version: 1, workflow_active: true, ...ep };
  const deps: WebhookDeps = {
    masterSecret: MASTER, nowSeconds: () => NOW, limit: async () => ({ allowed: true, remaining: 9, retryAfterSeconds: 0 }),
    getEndpoint: async () => endpoint,
    enqueue: async (a) => { const dup = queued.includes(a.key); if (!dup) queued.push(a.key); return { executionId: "e1", created: !dup }; },
    record: async (a) => { log.push({ outcome: a.outcome, detail: a.detail }); }, ...over,
  };
  const call = (body = '{"x":1}', o: { ts?: number; eventId?: string | null; sig?: string; version?: number } = {}) => {
    const ts = o.ts ?? NOW; const headers = new Headers({ "x-timestamp": String(ts), "x-signature": o.sig ?? sign(endpointSecret(MASTER, EP, o.version ?? 1), ts, body) });
    if (o.eventId !== null) headers.set("x-event-id", o.eventId ?? "evt-1");
    return processWebhook(deps, { endpointId: EP, headers, rawBody: body });
  };
  return { call, log, queued };
}

describe("webhook intake", () => {
  it("accepts a valid signed event, queues one execution and logs the outcome", async () => {
    const h = harness(); const r = await h.call();
    expect(r).toMatchObject({ status: 202, created: true, body: { ok: true, duplicate: false } });
    expect(h.queued).toEqual([`webhook:${EP}:evt-1`]); expect(h.log).toEqual([{ outcome: "accepted", detail: null }]);
  });
  it("treats a repeated event id as a duplicate (replay-safe)", async () => {
    const h = harness(); await h.call(); const r = await h.call();
    expect(r).toMatchObject({ status: 200, created: false, body: { duplicate: true } });
    expect(h.log.map((l) => l.outcome)).toEqual(["accepted", "duplicate"]);
  });
  it("answers every authentication failure identically", async () => {
    const wrong = await harness().call(undefined, { sig: "sha256=" + "0".repeat(64) });
    const stale = await harness().call(undefined, { ts: NOW - 1000 });
    const rotated = await harness().call(undefined, { version: 2 });
    const unknown = await harness({}, null).call();
    const revoked = await harness({}, { status: "revoked" }).call();
    for (const r of [wrong, stale, rotated, unknown, revoked]) expect(r).toMatchObject({ status: 401, body: { ok: false, error: "unauthorized" } });
  });
  it("records rejected attempts for known endpoints without storing payloads", async () => {
    const h = harness(); await h.call(undefined, { sig: "sha256=" + "0".repeat(64) }); await h.call(undefined, { ts: NOW - 1000 });
    expect(h.log.map((l) => l.outcome)).toEqual(["rejected_signature", "rejected_stale"]);
  });
  it("validates the event id and the body", async () => {
    expect((await harness().call(undefined, { eventId: null })).status).toBe(400);
    expect((await harness().call(undefined, { eventId: "bad id!" })).status).toBe(400);
    expect((await harness().call("not json")).status).toBe(400);
    expect((await harness().call("[1,2]")).status).toBe(400);
    expect((await harness().call("null")).status).toBe(400);
  });
  it("refuses oversized bodies before any signature work", async () => {
    const r = await harness().call("x".repeat(MAX_BODY_BYTES + 1));
    expect(r.status).toBe(413);
  });
  it("rate-limits per client and per endpoint, and fails closed when the limiter is down", async () => {
    const blocked = { allowed: false, remaining: 0, retryAfterSeconds: 9 };
    expect(await harness({ limit: async () => blocked }).call()).toMatchObject({ status: 429, headers: { "Retry-After": "9" } });
    const buckets: string[] = [];
    const h = harness({ limit: async (b) => { buckets.push(b); return b.startsWith("wh:ep:") ? blocked : { allowed: true, remaining: 1, retryAfterSeconds: 0 }; } });
    expect((await h.call()).status).toBe(429); expect(buckets[0]).toMatch(/^wh:ip:/); expect(h.log[0].outcome).toBe("rejected_rate");
    expect((await harness({ limit: async () => ({ error: true }) }).call()).status).toBe(503);
    expect(IP_LIMIT.limit).toBeGreaterThan(0); expect(ENDPOINT_LIMIT.limit).toBeGreaterThan(0);
  });
  it("is closed when the master secret is missing or weak", async () => {
    for (const m of [undefined, "", "short"]) expect((await harness({ masterSecret: m }).call()).status).toBe(503);
  });
  it("does not run an inactive workflow", async () => {
    const h = harness({}, { workflow_active: false }); const r = await h.call();
    expect(r.status).toBe(409); expect(h.queued).toEqual([]); expect(h.log[0].outcome).toBe("rejected_inactive");
  });
  it("hides queue failures behind a generic error", async () => {
    const h = harness({ enqueue: async () => { throw new Error("relation x does not exist"); } });
    const r = await h.call(); expect(r).toMatchObject({ status: 500, body: { error: "internal_error" } }); expect(JSON.stringify(r)).not.toContain("relation");
  });
  it("rejects a malformed endpoint id", async () => {
    const h = harness(); const r = await processWebhook({ ...({} as WebhookDeps), ...{ masterSecret: MASTER, nowSeconds: () => NOW, limit: async () => ({ allowed: true, remaining: 1, retryAfterSeconds: 0 }), getEndpoint: async () => null, enqueue: async () => ({ executionId: "", created: false }), record: async () => {} } }, { endpointId: "../etc/passwd", headers: new Headers(), rawBody: "{}" });
    expect(r.status).toBe(401); void h;
  });
});

// ---------------------------------------------------------------------------------------------- repository guards
const SRC = path.resolve(__dirname, "../src");
function walk(dir: string): string[] { return readdirSync(dir).flatMap((n) => { const f = path.join(dir, n); return statSync(f).isDirectory() ? walk(f) : /\.(ts|tsx)$/.test(f) ? [f] : []; }); }
const files = walk(SRC);
const rel = (f: string) => path.relative(path.resolve(SRC, ".."), f).split(path.sep).join("/");

describe("repository guards", () => {
  it("contains no credential-looking literals", () => {
    for (const f of files) {
      const t = readFileSync(f, "utf8");
      expect(t, rel(f)).not.toMatch(/sk-(ant-)?[A-Za-z0-9_-]{20,}/);
      expect(t, rel(f)).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./);
      expect(t, rel(f)).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
    }
  });
  it("only the intake routes may use the service-role client", () => {
    const allowed = new Set(["src/app/api/webhooks/[endpointId]/route.ts", "src/app/api/workflows/tick/route.ts", "src/lib/supabase/service.ts"]);
    for (const f of files) if (/supabase\/service["']/.test(readFileSync(f, "utf8"))) expect(allowed.has(rel(f)), `${rel(f)} must not use the service-role client`).toBe(true);
  });
  it("reads server secrets only in server-only code, never in client components", () => {
    for (const f of files) {
      const t = readFileSync(f, "utf8");
      if (/^["']use client["']/m.test(t.slice(0, 200))) expect(t, rel(f)).not.toMatch(/SERVICE_ROLE|WEBHOOK_MASTER_SECRET|CRON_SECRET/);
    }
  });
  it("every API route authenticates itself or is a documented public probe", () => {
    const routes = files.filter((f) => /src\/app\/api\/.*route\.ts$/.test(f.split(path.sep).join("/")));
    expect(routes.length).toBeGreaterThanOrEqual(4);
    for (const f of routes) {
      const r = rel(f), t = readFileSync(f, "utf8");
      if (r.includes("/health/") || r.includes("/ready/")) { expect(t, r).not.toMatch(/json\([^)]*process\.env\.[A-Z_]*(KEY|SECRET)[A-Z_]*\s*[,}]/); continue; }
      expect(/processWebhook|CRON_SECRET/.test(t), `${r} has no authentication`).toBe(true);
    }
  });
  it("public middleware paths for API routes are exactly the self-authenticating ones", () => {
    const t = readFileSync(path.join(SRC, "lib/supabase/middleware.ts"), "utf8");
    const m = t.match(/PUBLIC_PATHS = \[([^\]]+)\]/)![1];
    expect(m).toContain("/api/webhooks"); expect(m).toContain("/api/workflows/tick");
    expect(m.match(/\/api\//g)!.length).toBe(4);
  });
});
