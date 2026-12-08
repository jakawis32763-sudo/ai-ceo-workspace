"use client";

import { createContext, useActionState, useContext, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { clsx } from "clsx";
import type { FormState } from "@/lib/validation";

const FormCtx = createContext<FormState>({});

/** Form bound to a server action; shows field errors from zod validation. */
export function ActionForm({ action, children, className, resetOnSuccess = false }: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  children: ReactNode; className?: string; resetOnSuccess?: boolean;
}) {
  const [state, formAction] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok && resetOnSuccess) ref.current?.reset(); }, [state, resetOnSuccess]);
  return (
    <FormCtx.Provider value={state}>
      <form ref={ref} action={formAction} className={className} noValidate>
        {children}
        {state.message && (
          <p role="status" className={clsx("mt-3 text-sm", state.ok ? "text-ok" : "text-bad")}>{state.message}</p>
        )}
      </form>
    </FormCtx.Provider>
  );
}

type Opt = { value: string; label: string };
type FieldProps = {
  name: string; label: string; type?: string; defaultValue?: string | number | null;
  placeholder?: string; options?: Opt[]; textarea?: boolean; required?: boolean; hint?: string;
  className?: string; step?: string; rows?: number;
};

export function Field({ name, label, type = "text", defaultValue, placeholder, options, textarea, required, hint, className, step, rows = 3 }: FieldProps) {
  const { errors } = useContext(FormCtx);
  const err = errors?.[name];
  const common = {
    id: name, name, required, placeholder, "aria-invalid": !!err,
    defaultValue: defaultValue ?? undefined,
    className: clsx("input", err && "border-bad/60"),
  };
  return (
    <div className={className}>
      <label htmlFor={name} className="label">{label}{required && <span className="text-lav-400"> *</span>}</label>
      {options ? (
        <select {...common}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      ) : textarea ? (
        <textarea {...common} rows={rows} />
      ) : (
        <input {...common} type={type} step={step} />
      )}
      {err ? <p className="mt-1 text-xs text-bad">{err}</p> : hint ? <p className="mt-1 text-xs text-fog-400">{hint}</p> : null}
    </div>
  );
}

export function Checkbox({ name, label, defaultChecked }: { name: string; label: string; defaultChecked?: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm text-fog-300">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="size-4 accent-lav-400" />
      {label}
    </label>
  );
}

export function SubmitButton({ children, variant = "primary", confirm, pendingLabel = "Saving…" }: { children: ReactNode; variant?: "primary" | "ghost" | "danger"; confirm?: string; pendingLabel?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}
      className={variant === "primary" ? "btn-primary" : variant === "danger" ? "btn-danger" : "btn-ghost"}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
