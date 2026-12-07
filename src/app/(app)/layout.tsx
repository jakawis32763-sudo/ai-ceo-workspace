import { LogOut } from "lucide-react";
import { getAppContext } from "@/lib/context";
import { MobileNav, Sidebar } from "@/components/shell";
import { ScopeSwitcher } from "@/components/scope-switcher";
import { signOut } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { workspaces, scope, user, demoMode } = await getAppContext();
  return (
    <div className="flex min-h-dvh">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-ink-800 bg-ink-950/85 px-4 backdrop-blur sm:px-6">
          <MobileNav />
          <ScopeSwitcher scope={scope} options={workspaces.map((w) => ({ code: w.code, name: w.name }))} />
          <div className="ml-auto flex items-center gap-3">
            {demoMode && <span className="hidden rounded-md border border-warn/30 px-2 py-1 text-[11px] text-warn sm:inline">Demo data visible</span>}
            <span className="hidden max-w-48 truncate text-xs text-fog-400 md:inline">{user.email}</span>
            <form action={signOut}>
              <button className="btn-ghost px-2.5" aria-label="Sign out" title="Sign out"><LogOut className="size-4" /></button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
