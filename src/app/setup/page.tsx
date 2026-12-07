import { isSupabaseConfigured } from "@/lib/env";
import { redirect } from "next/navigation";

export const metadata = { title: "Setup required" };
export const dynamic = "force-dynamic";

export default function SetupPage() {
  if (isSupabaseConfigured()) redirect("/dashboard");
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="card max-w-lg p-6">
        <h1 className="text-lg font-semibold">Connect Supabase to continue</h1>
        <p className="mt-2 text-sm text-fog-400">
          The app stores everything in your own Supabase project. Nothing is saved until it is connected.
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-fog-300">
          <li>Create a Supabase project and run the SQL files in <code className="text-lav-300">supabase/migrations</code> in order.</li>
          <li>Copy <code className="text-lav-300">.env.example</code> to <code className="text-lav-300">.env.local</code> and fill in
            <code className="text-lav-300"> NEXT_PUBLIC_SUPABASE_URL</code> and <code className="text-lav-300">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>.</li>
          <li>Restart the dev server. See <code className="text-lav-300">docs/06-installation.md</code>.</li>
        </ol>
      </div>
    </main>
  );
}
