"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { Menu, X } from "lucide-react";
import { NAV } from "@/lib/nav";
import { ICONS } from "./icons";

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-0.5">
      {NAV.map((n) => {
        const Icon = ICONS[n.icon];
        const active = path === n.href || path.startsWith(n.href + "/");
        return (
          <Link
            key={n.key}
            href={n.href}
            onClick={onNavigate}
            className={clsx(
              "group flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition",
              active ? "bg-ink-800 text-fog-100" : "text-fog-400 hover:bg-ink-850 hover:text-fog-100",
            )}
          >
            <Icon className={clsx("size-4 shrink-0", active ? "text-lav-400" : "text-fog-400 group-hover:text-fog-300")} />
            <span className="flex-1 truncate">{n.label}</span>
            {!n.built && <span className="text-[10px] text-fog-400/70">P{n.phase}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-2.5">
      <span className="grid size-7 place-items-center rounded-lg bg-lav-400 text-xs font-bold text-ink-950">AI</span>
      <span className="text-sm font-semibold tracking-tight">CEO Workspace</span>
    </Link>
  );
}

export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-6 overflow-y-auto border-r border-ink-800 bg-ink-950 px-3 py-5 lg:flex">
      <Brand />
      <NavLinks />
    </aside>
  );
}

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Portal to <body>: the sticky header uses backdrop-blur, which would
  // otherwise confine a position:fixed drawer to the header's box.
  return (
    <div className="lg:hidden">
      <button aria-label="Open menu" onClick={() => setOpen(true)} className="btn-ghost px-2.5">
        <Menu className="size-4" />
      </button>
      {open && mounted && createPortal(
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button aria-label="Close menu" className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="relative flex h-full w-72 max-w-[85vw] flex-col gap-6 overflow-y-auto border-r border-ink-800 bg-ink-950 px-3 py-5">
            <div className="flex items-center justify-between">
              <Brand />
              <button aria-label="Close menu" onClick={() => setOpen(false)} className="btn-ghost px-2"><X className="size-4" /></button>
            </div>
            <NavLinks onNavigate={() => setOpen(false)} />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
