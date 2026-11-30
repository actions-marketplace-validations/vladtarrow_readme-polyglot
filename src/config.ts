import fs from "node:fs";
import path from "node:path";
import { DEFAULT_LANGUAGES, canonicalLang } from "./languages.ts";
import { DEFAULT_LOCKFILE } from "./lock.ts";

export type ProviderName = "openai" | "anthropic" | "gemini";

export interface Config {
  /** Source files, relative to the working directory. */
  files: string[];
  sourceLanguage: string;
  languages: string[];
  provider: ProviderName;
  model?: string;
  baseUrl?: string;
  /** Name of the environment variable that holds the API key. */
  apiKeyEnv?: string;
  /** Terms that stay untranslated. */
  glossary: string[];
  /** Extra style instructions: one string for all languages, or one per language. */
  instructions?: string | Record<string, string>;
  /** Insert a language bar when a file has none (existing bars are always kept current). */
  switcher: boolean;
  /** Overrides for language-bar labels, e.g. { "pt-BR": "Português (Brasil)" }. */
  labels: Record<string, string>;
  lockfile: string;
  concurrency: number;
  /** Extra attempts per chunk when an answer fails the checks. */
  retries: number;
  /** Longest text sent in one request; longer sections are split at blank lines. */
  maxChars: number;
  temperature?: number;
  /** Max output tokens (Anthropic requires it; others use it only when set). */
  maxOutputTokens?: number;
  timeoutMs: number;
  /** Base delay for HTTP retries (429/5xx). */
  retryBaseMs: number;
}

export const CONFIG_FILE = ".readme-polyglot.json";

export const DEFAULTS: Config = {
  files: ["README.md"],
  sourceLanguage: "en",
  languages: DEFAULT_LANGUAGES,
  provider: "openai",
  glossary: [],
  switcher: true,
  labels: {},
  lockfile: DEFAULT_LOCKFILE,
  concurrency: 4,
  retries: 2,
  maxChars: 6000,
  temperature: 0,
  timeoutMs: 180_000,
  retryBaseMs: 1000,
};

const KNOWN_KEYS = new Set<string>([...Object.keys(DEFAULTS), "model", "baseUrl", "apiKeyEnv", "instructions", "maxOutputTokens", "$schema"]);

export interface LoadedConfig {
  values: Partial<Config>;
  path?: string;
}

export function loadConfigFile(cwd: string, explicit?: string): LoadedConfig {
  const file = explicit ? path.resolve(cwd, explicit) : path.join(cwd, CONFIG_FILE);
  if (!fs.existsSync(file)) {
    if (explicit) throw new Error(`Config file not found: ${explicit}`);
    return { values: {} };
  }
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${(e as Error).message}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`${path.basename(file)} must contain a JSON object.`);
  const unknown = Object.keys(data).filter((k) => !KNOWN_KEYS.has(k));
  if (unknown.length) throw new Error(`${path.basename(file)}: unknown option(s) ${unknown.join(", ")}`);
  return { values: data as Partial<Config>, path: file };
}

function list(v: unknown, name: string): string[] {
  if (v === undefined) return [];
  if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.map((s) => s.trim()).filter(Boolean);
  throw new Error(`"${name}" must be a list of strings`);
}

function num(v: unknown, name: string, min: number): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min) throw new Error(`"${name}" must be a number >= ${min}`);
  return n;
}

/** Merge defaults, config file and command-line values (later wins), then validate. */
export function resolveConfig(...layers: Partial<Config>[]): Config {
  const merged: Record<string, unknown> = { ...DEFAULTS };
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer)) if (v !== undefined) merged[k] = v;
  }
  const provider = String(merged.provider);
  if (!["openai", "anthropic", "gemini"].includes(provider)) {
    throw new Error(`Unknown provider "${provider}". Use openai (any OpenAI-compatible server), anthropic or gemini.`);
  }
  const sourceLanguage = canonicalLang(String(merged.sourceLanguage));
  const languages = [...new Set(list(merged.languages, "languages").map(canonicalLang))].filter((l) => l !== sourceLanguage);
  if (!languages.length) throw new Error("No target languages. Pass --to zh-CN,es,de or set \"languages\" in the config.");
  const files = list(merged.files, "files");
  if (!files.length) throw new Error("No source files.");
  const labels = (merged.labels ?? {}) as Record<string, string>;
  if (typeof labels !== "object" || Array.isArray(labels)) throw new Error('"labels" must be an object');
  const instructions = merged.instructions as Config["instructions"];
  if (instructions !== undefined && typeof instructions !== "string" && (typeof instructions !== "object" || Array.isArray(instructions))) {
    throw new Error('"instructions" must be a string or an object keyed by language');
  }
  return {
    files,
    sourceLanguage,
    languages,
    provider: provider as ProviderName,
    model: merged.model ? String(merged.model) : undefined,
    baseUrl: merged.baseUrl ? String(merged.baseUrl) : undefined,
    apiKeyEnv: merged.apiKeyEnv ? String(merged.apiKeyEnv) : undefined,
    glossary: list(merged.glossary, "glossary"),
    instructions,
    switcher: merged.switcher !== false && merged.switcher !== "false",
    labels,
    lockfile: String(merged.lockfile),
    concurrency: Math.floor(num(merged.concurrency, "concurrency", 1)),
    retries: Math.floor(num(merged.retries, "retries", 0)),
    maxChars: Math.floor(num(merged.maxChars, "maxChars", 200)),
    temperature: merged.temperature === undefined || merged.temperature === null ? undefined : num(merged.temperature, "temperature", 0),
    maxOutputTokens: merged.maxOutputTokens === undefined ? undefined : Math.floor(num(merged.maxOutputTokens, "maxOutputTokens", 16)),
    timeoutMs: Math.floor(num(merged.timeoutMs, "timeoutMs", 1000)),
    retryBaseMs: Math.floor(num(merged.retryBaseMs, "retryBaseMs", 0)),
  };
}

export function instructionsFor(cfg: Config, lang: string): string | undefined {
  if (!cfg.instructions) return undefined;
  if (typeof cfg.instructions === "string") return cfg.instructions;
  return cfg.instructions[lang] ?? cfg.instructions["*"];
}
