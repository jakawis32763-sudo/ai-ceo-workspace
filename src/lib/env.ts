// Public Supabase settings only. Secret keys (service role, AI providers) are
// read exclusively in server code via serverEnv() and never shipped to the browser.
export const publicEnv = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
};

export const isSupabaseConfigured = () =>
  publicEnv.supabaseUrl.startsWith("http") && publicEnv.supabaseAnonKey.length > 20;

export function serverEnv() {
  if (typeof window !== "undefined") throw new Error("serverEnv() called in the browser");
  return {
    openaiKey: process.env.OPENAI_API_KEY ?? null,
    anthropicKey: process.env.ANTHROPIC_API_KEY ?? null,
  };
}
