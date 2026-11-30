import type { Config } from "./config.ts";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
}

export interface ChatResult {
  text: string;
  /** True when the model stopped at its output-token limit. */
  truncated: boolean;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  /** Host the requests go to (shown in logs; never includes the key). */
  readonly host: string;
  chat(req: ChatRequest): Promise<ChatResult>;
}

/** `fatal` errors stop the whole run (bad key, unknown model, server down); others fail one section. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly fatal = true,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export type Env = Record<string, string | undefined>;

interface HttpOptions {
  timeoutMs: number;
  retryBaseMs: number;
  maxAttempts?: number;
  log?: (msg: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryAfterMs(res: Response): number | undefined {
  const h = res.headers.get("retry-after");
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.min(Math.max(secs, 0), 60) * 1000;
  const date = Date.parse(h);
  if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 0), 60_000);
  return undefined;
}

function errorMessage(text: string): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
    if (m) return String(m).slice(0, 400);
  } catch {
    // not JSON
  }
  return text.replace(/\s+/g, " ").trim().slice(0, 400) || "(empty response)";
}

export async function postJson(url: string, headers: Record<string, string>, body: unknown, opts: HttpOptions): Promise<unknown> {
  const host = new URL(url).host;
  const maxAttempts = opts.maxAttempts ?? 5;
  for (let attempt = 1; ; attempt++) {
    const backoff = Math.min(opts.retryBaseMs * 2 ** (attempt - 1) + Math.random() * (opts.retryBaseMs / 2), 30_000);
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
    } catch (e) {
      const err = e as Error;
      const what = err.name === "TimeoutError" ? `timed out after ${Math.round(opts.timeoutMs / 1000)} s` : err.message;
      if (attempt >= maxAttempts) throw new ProviderError(`request to ${host} failed: ${what}`);
      opts.log?.(`request to ${host} failed (${what}); retry ${attempt}/${maxAttempts - 1}`);
      await sleep(backoff);
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new ProviderError(`${host} returned a response that is not JSON`);
      }
    }
    const retryable = res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500;
    if (retryable && attempt < maxAttempts) {
      const wait = retryAfterMs(res) ?? backoff;
      opts.log?.(`HTTP ${res.status} from ${host}; retry ${attempt}/${maxAttempts - 1} in ${(wait / 1000).toFixed(1)} s`);
      await sleep(wait);
      continue;
    }
    // 400 is usually about this one request (content filter, too long); the rest stop the run.
    throw new ProviderError(`HTTP ${res.status} from ${host}: ${errorMessage(text)}`, res.status, res.status !== 400 && res.status !== 413 && res.status !== 422);
  }
}

function requireModel(cfg: Config, example: string): string {
  if (!cfg.model) throw new ProviderError(`No model set. Pass --model (for example --model ${example}) or set "model" in .readme-polyglot.json.`);
  return cfg.model;
}

function requireKey(env: Env, name: string, provider: string): string {
  const key = env[name];
  if (!key) throw new ProviderError(`${name} is not set. Export your ${provider} API key in ${name} (or pick another variable with --api-key-env).`);
  return key;
}

/** Retries a request once without `temperature` when a model rejects it (some reasoning models do). */
function withTemperatureFallback(initial: boolean) {
  let send = initial;
  return async (call: (sendTemperature: boolean) => Promise<unknown>): Promise<unknown> => {
    try {
      return await call(send);
    } catch (e) {
      if (send && e instanceof ProviderError && e.status === 400 && /temperature/i.test(e.message)) {
        send = false;
        return call(false);
      }
      throw e;
    }
  };
}

type Json = Record<string, unknown>;

export function openaiCompatible(cfg: Config, env: Env, log?: (m: string) => void): Provider {
  const base = (cfg.baseUrl ?? env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const keyEnv = cfg.apiKeyEnv ?? "OPENAI_API_KEY";
  const official = /^https:\/\/api\.openai\.com(?:\/|$)/.test(base);
  const key = official ? requireKey(env, keyEnv, "OpenAI") : env[keyEnv];
  const model = requireModel(cfg, official ? "gpt-4.1-mini" : "qwen2.5:7b");
  const url = `${base}/chat/completions`;
  let tokenField: "max_tokens" | "max_completion_tokens" = "max_tokens";
  const fallback = withTemperatureFallback(cfg.temperature !== undefined);
  const http = { timeoutMs: cfg.timeoutMs, retryBaseMs: cfg.retryBaseMs, log };
  return {
    name: "openai",
    model,
    host: new URL(url).host,
    async chat(req) {
      const json = (await fallback((sendTemp) =>
        postJson(
          url,
          key ? { authorization: `Bearer ${key}` } : {},
          {
            model,
            messages: [{ role: "system", content: req.system }, ...req.messages],
            ...(sendTemp ? { temperature: cfg.temperature } : {}),
            ...(cfg.maxOutputTokens ? { [tokenField]: cfg.maxOutputTokens } : {}),
          },
          http,
        ).catch((e: unknown) => {
          // Newer OpenAI models want max_completion_tokens; local servers know max_tokens.
          if (e instanceof ProviderError && e.status === 400 && tokenField === "max_tokens" && /max_completion_tokens/.test(e.message)) {
            tokenField = "max_completion_tokens";
          }
          if (e instanceof ProviderError && e.status === 404 && !/\/v\d+$/.test(base)) {
            throw new ProviderError(`${e.message} (OpenAI-compatible servers usually want a base URL ending in /v1, e.g. http://localhost:11434/v1)`, 404);
          }
          throw e;
        }),
      )) as Json;
      const choice = (json.choices as Json[] | undefined)?.[0];
      const message = choice?.message as Json | undefined;
      let text = message?.content as unknown;
      if (Array.isArray(text)) text = text.map((part: Json) => (typeof part.text === "string" ? part.text : "")).join("");
      if (typeof text !== "string") throw new ProviderError(`unexpected response from ${new URL(url).host}: no message content`, undefined, false);
      return { text, truncated: choice?.finish_reason === "length" };
    },
  };
}

export function anthropic(cfg: Config, env: Env, log?: (m: string) => void): Provider {
  const base = (cfg.baseUrl ?? env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com").replace(/\/+$/, "").replace(/\/v1$/, "");
  const key = requireKey(env, cfg.apiKeyEnv ?? "ANTHROPIC_API_KEY", "Anthropic");
  const model = requireModel(cfg, "claude-haiku-5-5");
  const url = `${base}/v1/messages`;
  const fallback = withTemperatureFallback(cfg.temperature !== undefined);
  const http = { timeoutMs: cfg.timeoutMs, retryBaseMs: cfg.retryBaseMs, log };
  return {
    name: "anthropic",
    model,
    host: new URL(url).host,
    async chat(req) {
      const json = (await fallback((sendTemp) =>
        postJson(
          url,
          { "x-api-key": key, "anthropic-version": "2023-06-01" },
          {
            model,
            max_tokens: cfg.maxOutputTokens ?? 4096,
            system: req.system,
            messages: req.messages,
            ...(sendTemp ? { temperature: cfg.temperature } : {}),
          },
          http,
        ),
      )) as Json;
      const blocks = (json.content as Json[] | undefined) ?? [];
      const text = blocks
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("");
      if (!blocks.length) throw new ProviderError(`unexpected response from ${new URL(url).host}: no content`, undefined, false);
      return { text, truncated: json.stop_reason === "max_tokens" };
    },
  };
}

export function gemini(cfg: Config, env: Env, log?: (m: string) => void): Provider {
  const base = (cfg.baseUrl ?? env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const keyEnv = cfg.apiKeyEnv ?? (env.GEMINI_API_KEY ? "GEMINI_API_KEY" : env.GOOGLE_API_KEY ? "GOOGLE_API_KEY" : "GEMINI_API_KEY");
  const key = requireKey(env, keyEnv, "Gemini");
  const model = requireModel(cfg, "gemini-2.5-flash").replace(/^models\//, "");
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const fallback = withTemperatureFallback(cfg.temperature !== undefined);
  const http = { timeoutMs: cfg.timeoutMs, retryBaseMs: cfg.retryBaseMs, log };
  return {
    name: "gemini",
    model,
    host: new URL(url).host,
    async chat(req) {
      const json = (await fallback((sendTemp) =>
        postJson(
          url,
          { "x-goog-api-key": key },
          {
            systemInstruction: { parts: [{ text: req.system }] },
            contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
            generationConfig: {
              ...(sendTemp ? { temperature: cfg.temperature } : {}),
              ...(cfg.maxOutputTokens ? { maxOutputTokens: cfg.maxOutputTokens } : {}),
            },
          },
          http,
        ),
      )) as Json;
      const cand = (json.candidates as Json[] | undefined)?.[0];
      if (!cand) {
        const reason = (json.promptFeedback as Json | undefined)?.blockReason;
        throw new ProviderError(`Gemini returned no candidate${reason ? ` (blocked: ${String(reason)})` : ""}`, undefined, false);
      }
      const parts = ((cand.content as Json | undefined)?.parts as Json[] | undefined) ?? [];
      const text = parts
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text as string)
        .join("");
      if (!text && cand.finishReason && cand.finishReason !== "STOP" && cand.finishReason !== "MAX_TOKENS") {
        throw new ProviderError(`Gemini stopped without text (finishReason ${String(cand.finishReason)})`, undefined, false);
      }
      return { text, truncated: cand.finishReason === "MAX_TOKENS" };
    },
  };
}

export function createProvider(cfg: Config, env: Env = process.env, log?: (m: string) => void): Provider {
  switch (cfg.provider) {
    case "anthropic":
      return anthropic(cfg, env, log);
    case "gemini":
      return gemini(cfg, env, log);
    default:
      return openaiCompatible(cfg, env, log);
  }
}
