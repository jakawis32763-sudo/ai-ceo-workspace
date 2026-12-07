import Link from "next/link";
import { clsx } from "clsx";
import type { ReactNode } from "react";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-fog-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx("card min-w-0 p-4 sm:p-5", className)}>
      {(title || action) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-sm font-medium text-fog-300">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, tone = "default", href }: {
  label: string; value: ReactNode; hint?: ReactNode; tone?: "default" | "ok" | "warn" | "bad" | "muted"; href?: string;
}) {
  const body = (
    <div className={clsx("card h-full p-4 transition", href && "hover:border-ink-600")}>
      <p className="text-xs text-fog-400">{label}</p>
      <p className={clsx("mt-1.5 text-xl font-semibold tabular-nums tracking-tight sm:text-2xl", {
        "text-ok": tone === "ok", "text-warn": tone === "warn", "text-bad": tone === "bad", "text-fog-400": tone === "muted",
      })}>{value}</p>
      {hint && <p className="mt-1 text-xs text-fog-400">{hint}</p>}
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

const badgeTones = {
  default: "border-ink-600 text-fog-300",
  lav: "border-lav-500/40 bg-lav-900/40 text-lav-300",
  ok: "border-ok/30 text-ok",
  warn: "border-warn/30 text-warn",
  bad: "border-bad/30 text-bad",
} as const;
export function Badge({ children, tone = "default", title }: { children: ReactNode; tone?: keyof typeof badgeTones; title?: string }) {
  return (
    <span title={title} className={clsx("inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium", badgeTones[tone])}>
      {children}
    </span>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-ink-700 px-4 py-8 text-center text-sm text-fog-400">
      <p>{children}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function WsTag({ code, name }: { code: string; name?: string }) {
  return (
    <span title={name} className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-ink-700 px-1 text-[10px] font-semibold text-fog-300">
      {code}
    </span>
  );
}

export function DemoTag() {
  return <Badge tone="warn" title="Sample data — demo mode only">DEMO</Badge>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-bad/30 bg-bad/5 px-3 py-2 text-sm text-bad">{children}</div>;
}
