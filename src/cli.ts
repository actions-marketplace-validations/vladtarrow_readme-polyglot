import { check } from "./check.ts";
import { type Config, loadConfigFile, resolveConfig } from "./config.ts";
import { ProviderError } from "./providers.ts";
import { applySwitcher } from "./switcher-command.ts";
import { type TranslateReport, translate } from "./translate.ts";
import { VERSION } from "./version.ts";

const HELP = `readme-polyglot ${VERSION}
Keep your README in 7+ languages in sync. Only new and changed sections go to the model;
code, links and markup are protected and checked byte for byte.

Usage
  readme-polyglot translate [files...] [options]   translate new and changed sections
  readme-polyglot check [files...] [options]       exit 1 if a translation is missing or stale (no model calls)
  readme-polyglot switcher [files...] [options]    insert or update the language bar in every file

Options
  --to <langs>           target languages, comma-separated (default zh-CN,es,de,fr,it,pt-BR)
  --from <lang>          source language (default en)
  --provider <name>      openai | anthropic | gemini (default openai = any OpenAI-compatible server)
  --model <name>         model name (required for translate)
  --base-url <url>       API base URL, e.g. http://localhost:11434/v1 for Ollama
  --api-key-env <NAME>   environment variable that holds the API key
  --glossary <terms>     comma-separated terms to keep untranslated
  --config <file>        config file (default .readme-polyglot.json)
  --lockfile <file>      lockfile (default readme-polyglot.lock.json)
  --concurrency <n>      parallel requests (default 4; use 1 for a local model)
  --max-chars <n>        longest text per request (default 6000)
  --retries <n>          extra attempts when an answer fails the checks (default 2)
  --temperature <t>      sampling temperature (default 0)
  --max-output-tokens <n>  output-token limit per request (Anthropic default 4096)
  --dry-run              show what would be translated; no requests, no writes
  --force                re-translate every section
  --adopt                accept the existing translations as they are (tracked or not)
  --overwrite            re-translate existing untracked translations
  --no-switcher          do not insert a language bar where there is none
  --strict               check: warnings fail too
  --json                 print the result as JSON
  -q, --quiet            print errors only
  -h, --help             show this help
  -v, --version          show the version

API keys come from environment variables only: OPENAI_API_KEY, ANTHROPIC_API_KEY,
GEMINI_API_KEY (or the one named by --api-key-env). Local servers need no key.

Examples
  readme-polyglot translate README.md --to zh-CN,es,de --model gpt-4.1-mini
  readme-polyglot translate --provider openai --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1
  readme-polyglot check
`;

type Flags = Record<string, string | boolean>;

const VALUE_FLAGS = new Set([
  "to",
  "from",
  "provider",
  "model",
  "base-url",
  "api-key-env",
  "glossary",
  "config",
  "lockfile",
  "concurrency",
  "max-chars",
  "retries",
  "temperature",
  "max-output-tokens",
  "timeout",
]);
const BOOL_FLAGS = new Set(["dry-run", "force", "adopt", "overwrite", "no-switcher", "switcher", "strict", "json", "quiet", "help", "version"]);
const SHORT: Record<string, string> = { h: "help", v: "version", q: "quiet" };

export class UsageError extends Error {}

export function parseArgs(argv: string[]): { command?: string; files: string[]; flags: Flags } {
  const flags: Flags = {};
  const files: string[] = [];
  let command: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      files.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      if (VALUE_FLAGS.has(name)) {
        const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
        if (value === undefined || (eq < 0 && value.startsWith("--"))) throw new UsageError(`--${name} needs a value`);
        flags[name] = value;
      } else if (BOOL_FLAGS.has(name)) {
        if (eq >= 0) throw new UsageError(`--${name} takes no value`);
        flags[name] = true;
      } else {
        throw new UsageError(`unknown option --${name} (see --help)`);
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      for (const ch of arg.slice(1)) {
        const long = SHORT[ch];
        if (!long) throw new UsageError(`unknown option -${ch} (see --help)`);
        flags[long] = true;
      }
      continue;
    }
    if (!command) command = arg;
    else files.push(arg);
  }
  return { command, files, flags };
}

function str(flags: Flags, name: string): string | undefined {
  const v = flags[name];
  return typeof v === "string" ? v : undefined;
}

export function configFromArgs(cwd: string, files: string[], flags: Flags): Config {
  const loaded = loadConfigFile(cwd, str(flags, "config"));
  const cli: Partial<Config> = {};
  if (files.length) cli.files = files;
  if (str(flags, "to")) cli.languages = str(flags, "to")!.split(",");
  if (str(flags, "from")) cli.sourceLanguage = str(flags, "from");
  if (str(flags, "provider")) cli.provider = str(flags, "provider") as Config["provider"];
  if (str(flags, "model")) cli.model = str(flags, "model");
  if (str(flags, "base-url")) cli.baseUrl = str(flags, "base-url");
  if (str(flags, "api-key-env")) cli.apiKeyEnv = str(flags, "api-key-env");
  if (str(flags, "lockfile")) cli.lockfile = str(flags, "lockfile");
  if (str(flags, "concurrency")) cli.concurrency = Number(str(flags, "concurrency"));
  if (str(flags, "max-chars")) cli.maxChars = Number(str(flags, "max-chars"));
  if (str(flags, "retries")) cli.retries = Number(str(flags, "retries"));
  if (str(flags, "temperature")) cli.temperature = Number(str(flags, "temperature"));
  if (str(flags, "max-output-tokens")) cli.maxOutputTokens = Number(str(flags, "max-output-tokens"));
  if (str(flags, "timeout")) cli.timeoutMs = Number(str(flags, "timeout")) * 1000;
  if (flags["no-switcher"]) cli.switcher = false;
  if (str(flags, "glossary")) {
    const base = Array.isArray(loaded.values.glossary) ? loaded.values.glossary : [];
    cli.glossary = [...base, ...str(flags, "glossary")!.split(",")];
  }
  return resolveConfig(loaded.values, cli);
}

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = paint("32");
const red = paint("31");
const yellow = paint("33");
const dim = paint("2");

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

export function formatTranslate(rep: TranslateReport, dryRun: boolean): string {
  const lines: string[] = [];
  const byFile = new Map<string, typeof rep.reports>();
  for (const r of rep.reports) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  for (const [file, list] of byFile) {
    lines.push(`${file} -> ${list.map((r) => r.lang).join(", ")}`);
    const w = Math.max(...list.map((r) => r.lang.length));
    for (const r of list) {
      const head = `  ${pad(r.lang, w)}  `;
      if (r.status === "skipped") {
        lines.push(head + yellow(`skipped: ${r.note ?? ""}`));
        continue;
      }
      if (r.status === "planned") {
        lines.push(`${head}${r.translated} to translate, ${r.reused} reused, ${r.chars.toLocaleString("en-US")} chars   ${dim(r.target)}`);
        continue;
      }
      const parts = [`${r.translated} translated`, `${r.reused} reused`];
      if (r.copied) parts.push(`${r.copied} copied`);
      if (r.failed.length) parts.push(red(`${r.failed.length} FAILED`));
      if (r.spansVerified) parts.push(`${r.spansVerified} protected spans verified`);
      const state = r.status === "written" ? r.target : dim(`${r.target} (unchanged)`);
      lines.push(`${head}${parts.join(", ")}   ${state}`);
      for (const f of r.failed) lines.push(`${" ".repeat(w + 4)}${red(f.section)}: ${f.problems.join("; ")} ${dim("(kept the source text)")}`);
      if (r.note) lines.push(`${" ".repeat(w + 4)}${dim(r.note)}`);
    }
  }
  for (const n of rep.notes) lines.push(dim(n));
  for (const e of rep.errors) lines.push(red(e));
  if (dryRun) lines.push(dim("Dry run: nothing was sent or written."));
  else if (rep.written.length) lines.push(`Wrote ${rep.written.length} file(s) with ${rep.requests} request(s).`);
  else lines.push(green("Everything is up to date."));
  return lines.join("\n");
}

export async function main(argv: string[], cwd = process.cwd()): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`readme-polyglot: ${(e as Error).message}\n`);
    return 2;
  }
  const { command, files, flags } = parsed;
  if (flags.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (flags.help || !command) {
    process.stdout.write(HELP);
    return command || flags.help ? 0 : 2;
  }
  const quiet = !!flags.quiet;
  const json = !!flags.json;
  const out = (s: string) => {
    if (!quiet) process.stdout.write(`${s}\n`);
  };
  try {
    const cfg = configFromArgs(cwd, files, flags);
    if (command === "translate") {
      const started = Date.now();
      const rep = await translate({
        config: cfg,
        cwd,
        dryRun: !!flags["dry-run"],
        force: !!flags.force,
        adopt: !!flags.adopt,
        overwrite: !!flags.overwrite,
        log: (m) => {
          if (!quiet && !json) process.stderr.write(`${dim(m)}\n`);
        },
      });
      if (json) process.stdout.write(`${JSON.stringify({ ...rep, seconds: (Date.now() - started) / 1000 }, null, 2)}\n`);
      else out(formatTranslate(rep, !!flags["dry-run"]));
      if (!rep.ok && quiet) {
        for (const r of rep.reports) for (const f of r.failed) process.stderr.write(`${r.target} ${f.section}: ${f.problems.join("; ")}\n`);
        for (const e of rep.errors) process.stderr.write(`${e}\n`);
      }
      return rep.ok ? 0 : 1;
    }
    if (command === "check") {
      const res = check({ config: cfg, cwd, strict: !!flags.strict });
      if (json) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return res.ok ? 0 : 1;
      }
      const byFile = new Map<string, typeof res.checked>();
      for (const c of res.checked) byFile.set(c.file, [...(byFile.get(c.file) ?? []), c]);
      const lines: string[] = [];
      for (const [file, list] of byFile) {
        lines.push(file);
        const w = Math.max(...list.map((c) => c.lang.length));
        for (const c of list) {
          const mine = res.issues.filter((i) => i.file === file && i.lang === c.lang);
          const shown = mine.filter((i) => i.level !== "info" || mine.every((x) => x.level === "info"));
          const head = `  ${pad(c.lang, w)}  `;
          if (!shown.length || (c.status === "ok" && shown.every((i) => i.level === "info"))) {
            const info = shown.length ? dim(` (${shown.map((i) => i.message).join("; ")})`) : "";
            lines.push(head + green("ok") + info);
            for (const i of mine.filter((i) => i.level === "warning")) lines.push(`${" ".repeat(w + 4)}${yellow(`warning: ${i.message}`)}`);
            continue;
          }
          const [first, ...rest] = shown;
          const tint = first!.level === "error" ? red : yellow;
          lines.push(head + tint(`${first!.code}: ${first!.message}`));
          for (const i of rest) lines.push(`${" ".repeat(w + 4)}${(i.level === "error" ? red : yellow)(`${i.code}: ${i.message}`)}`);
        }
      }
      for (const i of res.issues.filter((x) => !x.lang)) lines.push(red(i.message));
      const bad = res.checked.filter((c) => c.status !== "ok").length;
      if (res.ok) lines.push(green(`All ${res.checked.length} translation(s) are up to date.`));
      else lines.push(red(`${bad || "Some"} of ${res.checked.length} translation(s) need work. Run: readme-polyglot translate`));
      if (!quiet || !res.ok) process.stdout.write(`${lines.join("\n")}\n`);
      return res.ok ? 0 : 1;
    }
    if (command === "switcher") {
      const changes = applySwitcher(cfg, cwd, { dryRun: !!flags["dry-run"] });
      if (json) process.stdout.write(`${JSON.stringify(changes, null, 2)}\n`);
      else for (const c of changes) out(`  ${pad(c.action, 9)} ${c.file}`);
      return 0;
    }
    process.stderr.write(`readme-polyglot: unknown command "${command}" (use translate, check or switcher)\n`);
    return 2;
  } catch (e) {
    const msg = e instanceof ProviderError || e instanceof UsageError ? e.message : (e as Error).message || String(e);
    process.stderr.write(`readme-polyglot: ${msg}\n`);
    return 2;
  }
}
