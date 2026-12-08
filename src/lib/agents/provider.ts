// Provider-independent chat adapter. Keys are read on the server only (serverEnv()).
import { serverEnv } from "../env";

export type ChatMsg = { role: "user" | "assistant"; content: string };
export interface ChatRequest { system: string; messages: ChatMsg[]; maxTokens?: number }
export interface ChatResult { text: string; provider: "anthropic" | "openai"; model: string; usage: { input?: number; output?: number } }

export class ProviderUnavailable extends Error {}
export class ProviderError extends Error {
  /** Set when the provider may still charge for the failed call, so the budget ledger must record it. */
  constructor(message: string, public billing?: { input?: number; output?: number; model: string }) { super(message); }
}

type Deps = { fetch?: typeof fetch; keys?: { anthropicKey: string | null; openaiKey: string | null }; model?: string };

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
export const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";

export function activeProvider(keys = serverEnv()): "anthropic" | "openai" | null {
  return keys.anthropicKey ? "anthropic" : keys.openaiKey ? "openai" : null;
}

function friendly(status: number): string {
  if (status === 401 || status === 403) return "The AI provider rejected the API key. Check the key in Vercel → Environment Variables.";
  if (status === 429) return "The AI provider is rate-limiting or out of credit. Try again shortly or check the provider account.";
  if (status === 404) return "The configured AI model was not found. Check ANTHROPIC_MODEL_HAIKU / ANTHROPIC_MODEL_SONNET in Vercel.";
  if (status >= 500) return "The AI provider is temporarily unavailable. Try again in a moment.";
  return `The AI provider returned an error (${status}).`;
}

export async function complete(req: ChatRequest, deps: Deps = {}): Promise<ChatResult> {
  const keys = deps.keys ?? serverEnv();
  const f = deps.fetch ?? fetch;
  const provider = activeProvider(keys);
  if (!provider) throw new ProviderUnavailable("AI is not connected yet. Add ANTHROPIC_API_KEY (or OPENAI_API_KEY) in Vercel → Settings → Environment Variables, then redeploy.");
  const maxTokens = req.maxTokens ?? 1800;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 55_000);
  let sentModel = "";
  try {
    if (provider === "anthropic") {
      const model = deps.model ?? process.env.AI_MODEL ?? DEFAULT_ANTHROPIC_MODEL;
      sentModel = model;
      // The 5.5 models think by default and thinking is billed as output: keep effort low to protect the budget.
      const effort = /-5-5$/.test(model) ? { output_config: { effort: "low" } } : {};
      const res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", "x-api-key": keys.anthropicKey!, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: maxTokens, system: req.system, messages: req.messages, ...effort }),
      });
      if (!res.ok) throw new ProviderError(friendly(res.status));
      const j = (await res.json()) as { content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number }; model?: string };
      const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
      if (!text) throw new ProviderError("The AI returned an empty answer. Try rephrasing the request.", { input: j.usage?.input_tokens, output: j.usage?.output_tokens, model: j.model ?? model });
      return { text, provider, model: j.model ?? model, usage: { input: j.usage?.input_tokens, output: j.usage?.output_tokens } };
    }
    const model = deps.model ?? process.env.AI_MODEL ?? DEFAULT_OPENAI_MODEL;
    const res = await f("https://api.openai.com/v1/chat/completions", {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${keys.openaiKey}` },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "system", content: req.system }, ...req.messages] }),
    });
    if (!res.ok) throw new ProviderError(friendly(res.status));
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; model?: string };
    const text = (j.choices?.[0]?.message?.content ?? "").trim();
    if (!text) throw new ProviderError("The AI returned an empty answer. Try rephrasing the request.");
    return { text, provider, model: j.model ?? model, usage: { input: j.usage?.prompt_tokens, output: j.usage?.completion_tokens } };
  } catch (e) {
    if (e instanceof ProviderError || e instanceof ProviderUnavailable) throw e;
    if (e instanceof Error && e.name === "AbortError") throw new ProviderError("The AI took too long to answer. Try a shorter request.", sentModel ? { model: sentModel } : undefined);
    throw new ProviderError("Could not reach the AI provider. Try again in a moment.");
  } finally {
    clearTimeout(timer);
  }
}
