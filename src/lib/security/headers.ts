/**
 * Response headers for every page. HSTS/nosniff/frame/referrer/permissions are enforced.
 * The CSP ships in Report-Only mode first: Next.js inlines scripts, so a strict policy must be observed before it is enforced (docs/15).
 */
export type HeaderRule = { source: string; headers: { key: string; value: string }[] };

export function cspPolicy(supabaseOrigin: string | null, dev = false): string {
  const supa = supabaseOrigin ? [supabaseOrigin, supabaseOrigin.replace(/^https:/, "wss:")] : [];
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${supa.join(" ")}`.trim(),
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
}

export function securityHeaders(opts: { supabaseUrl?: string; dev?: boolean } = {}): HeaderRule[] {
  let origin: string | null = null;
  try { origin = opts.supabaseUrl ? new URL(opts.supabaseUrl).origin : null; } catch { origin = null; }
  const base = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Content-Security-Policy-Report-Only", value: cspPolicy(origin, opts.dev) },
  ];
  if (!opts.dev) base.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
  return [{ source: "/:path*", headers: base }];
}
