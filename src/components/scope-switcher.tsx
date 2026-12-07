"use client";

import { useRef } from "react";
import { setScope } from "@/app/(app)/actions";

export function ScopeSwitcher({ scope, options }: { scope: string; options: { code: string; name: string }[] }) {
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form ref={ref} action={setScope}>
      <label htmlFor="scope" className="sr-only">Workspace</label>
      <select
        id="scope"
        name="scope"
        defaultValue={scope}
        key={scope}
        onChange={() => ref.current?.requestSubmit()}
        className="input h-9 w-auto max-w-[60vw] py-1.5 pr-8 text-sm sm:max-w-none"
      >
        <option value="all">All businesses</option>
        {options.map((o) => <option key={o.code} value={o.code}>{o.code} · {o.name}</option>)}
      </select>
      <noscript><button className="btn-ghost ml-2">Apply</button></noscript>
    </form>
  );
}
