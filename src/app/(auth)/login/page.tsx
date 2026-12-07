import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { signIn, signUp } from "./actions";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const allowSignup = process.env.ALLOW_SIGNUP === "true";
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-lav-400 text-sm font-bold text-ink-950">AI</span>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">AI CEO Workspace</h1>
            <p className="text-xs text-fog-400">Your personal business headquarters</p>
          </div>
        </div>
        <div className="card p-5">
          <ActionForm action={signIn} className="space-y-4">
            <input type="hidden" name="next" value={next ?? ""} />
            <Field name="email" label="Email" type="email" required />
            <Field name="password" label="Password" type="password" required />
            <SubmitButton>Sign in</SubmitButton>
          </ActionForm>
        </div>
        {allowSignup && (
          <details className="mt-4 text-sm text-fog-400">
            <summary className="cursor-pointer">Create the owner account</summary>
            <div className="card mt-3 p-5">
              <ActionForm action={signUp} className="space-y-4">
                <Field name="email" label="Email" type="email" required />
                <Field name="password" label="Password" type="password" required hint="At least 8 characters" />
                <SubmitButton variant="ghost">Create account</SubmitButton>
              </ActionForm>
            </div>
            <p className="mt-2 text-xs">Turn sign-up off (ALLOW_SIGNUP=false) once the owner account exists.</p>
          </details>
        )}
      </div>
    </main>
  );
}
