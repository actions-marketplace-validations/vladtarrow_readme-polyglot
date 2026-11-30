/**
 * GitHub Action entry point (bundled to dist/action.js).
 *
 * mode "pr" (default): translate changed sections, then push the result to a bot branch and
 * open a pull request. The branch only ever moves forward: each update is a new commit whose
 * parents are the previous branch tip and the base commit, so no force-push is needed and
 * edits made in an open translation PR are kept (the next run starts from them).
 * mode "check": fail when a translation is missing or stale. No model calls.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { check } from "./check.ts";
import { type Config, loadConfigFile, resolveConfig } from "./config.ts";
import { toKey, variantPath } from "./languages.ts";
import { type TranslateReport, translate } from "./translate.ts";

type Env = Record<string, string | undefined>;

export function input(env: Env, name: string): string {
  return (env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "").trim();
}

function cmd(command: string, message: string, props = ""): void {
  const esc = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  process.stdout.write(`::${command}${props ? ` ${props}` : ""}::${esc(message)}\n`);
}

function appendFile(file: string | undefined, text: string): void {
  if (file) fs.appendFileSync(file, text, "utf8");
}

function setOutput(env: Env, name: string, value: string): void {
  if (env.GITHUB_OUTPUT) appendFile(env.GITHUB_OUTPUT, `${name}<<__RP_EOF__\n${value}\n__RP_EOF__\n`);
}

export function git(cwd: string, args: string[], env: Env = {}): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

const BOT = {
  GIT_AUTHOR_NAME: "github-actions[bot]",
  GIT_AUTHOR_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
  GIT_COMMITTER_NAME: "github-actions[bot]",
  GIT_COMMITTER_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
};

async function api(env: Env, token: string, method: string, route: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const base = (env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
  const res = await fetch(`${base}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "readme-polyglot-action",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

function configFromInputs(env: Env, cwd: string): Config {
  const loaded = loadConfigFile(cwd, input(env, "config") || undefined);
  const layer: Partial<Config> = {};
  const files = input(env, "files");
  if (files) layer.files = files.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const langs = input(env, "languages");
  if (langs) layer.languages = langs.split(/[\n,]/);
  if (input(env, "source-language")) layer.sourceLanguage = input(env, "source-language");
  if (input(env, "provider")) layer.provider = input(env, "provider") as Config["provider"];
  if (input(env, "model")) layer.model = input(env, "model");
  if (input(env, "base-url")) layer.baseUrl = input(env, "base-url");
  if (input(env, "concurrency")) layer.concurrency = Number(input(env, "concurrency"));
  const glossary = input(env, "glossary");
  if (glossary) layer.glossary = [...(Array.isArray(loaded.values.glossary) ? loaded.values.glossary : []), ...glossary.split(/[\n,]/)];
  return resolveConfig(loaded.values, layer);
}

function keyEnvName(cfg: Config, env: Env): string {
  if (cfg.apiKeyEnv) return cfg.apiKeyEnv;
  if (cfg.provider === "anthropic") return "ANTHROPIC_API_KEY";
  if (cfg.provider === "gemini") return env.GOOGLE_API_KEY && !env.GEMINI_API_KEY ? "GOOGLE_API_KEY" : "GEMINI_API_KEY";
  return "OPENAI_API_KEY";
}

function summaryTable(rep: TranslateReport): string {
  const rows = rep.reports.map(
    (r) => `| ${r.target} | ${r.status} | ${r.translated} | ${r.reused} | ${r.failed.length ? `**${r.failed.length}**` : "0"} |`,
  );
  return ["| File | Status | Translated | Reused | Failed |", "| --- | --- | ---: | ---: | ---: |", ...rows].join("\n");
}

function prBody(rep: TranslateReport): string {
  const failures = rep.reports.flatMap((r) => r.failed.map((f) => `- \`${r.target}\` ${f.section}: ${f.problems.join("; ")}`));
  return [
    "Sections of the source changed, so [readme-polyglot](https://github.com/vladtarrow/readme-polyglot) re-translated them. Unchanged sections were kept as they are.",
    "",
    summaryTable(rep),
    "",
    ...(failures.length ? ["These sections failed the checks and keep the source text for now:", "", ...failures, ""] : []),
    "Code blocks, inline code, links and HTML were protected and checked byte for byte. The wording is machine translation: please review it before merging. Edits you push to this branch are kept by later runs.",
  ].join("\n");
}

export async function run(env: Env = process.env): Promise<number> {
  const cwd = env.GITHUB_WORKSPACE || process.cwd();
  const mode = input(env, "mode") || "pr";
  let cfg: Config;
  try {
    cfg = configFromInputs(env, cwd);
  } catch (e) {
    cmd("error", (e as Error).message);
    return 1;
  }

  if (mode === "check") {
    const res = check({ config: cfg, cwd, strict: input(env, "strict") === "true" });
    for (const i of res.issues) {
      if (i.level === "info") continue;
      cmd(i.level === "error" ? "error" : "warning", i.message, `file=${i.lang ? variantPath(i.file, i.lang) : i.file}`);
    }
    setOutput(env, "stale", String(!res.ok));
    appendFile(env.GITHUB_STEP_SUMMARY, `### readme-polyglot check\n\n${res.ok ? "All translations are up to date." : `${res.checked.filter((c) => c.status !== "ok").length} translation(s) need an update.`}\n`);
    return res.ok ? 0 : 1;
  }
  if (mode !== "pr") {
    cmd("error", `Unknown mode "${mode}". Use "pr" or "check".`);
    return 1;
  }
  if ((env.GITHUB_EVENT_NAME ?? "").startsWith("pull_request")) {
    cmd("error", 'mode "pr" runs on push or workflow_dispatch. On pull requests use mode: check.');
    return 1;
  }

  const apiKey = input(env, "api-key");
  const keyName = keyEnvName(cfg, env);
  const providerEnv: Env = { ...env };
  if (apiKey) {
    process.stdout.write(`::add-mask::${apiKey}\n`);
    providerEnv[keyName] = apiKey;
  }

  const token = input(env, "github-token") || env.GITHUB_TOKEN || "";
  const repo = env.GITHUB_REPOSITORY ?? "";
  const base = input(env, "base") || env.GITHUB_REF_NAME || "";
  if (!repo || !base) {
    cmd("error", "GITHUB_REPOSITORY and the base branch are unknown. Is this running in GitHub Actions?");
    return 1;
  }
  const branch = input(env, "branch") || `readme-polyglot/${base}`;
  const owner = repo.split("/")[0]!;
  if (branch === base) {
    cmd("error", `The translation branch must differ from the base branch (both are "${base}"). This Action never pushes to the base.`);
    return 1;
  }

  // Tracked files the run may change.
  const paths = new Set<string>([toKey(cwd, cfg.lockfile)]);
  for (const f of cfg.files) {
    const key = toKey(cwd, f);
    paths.add(key);
    for (const l of cfg.languages) paths.add(variantPath(key, l));
  }

  // Start from an open translation PR, so edits made there survive.
  let tip = "";
  try {
    const ls = git(cwd, ["ls-remote", "--heads", "origin", `refs/heads/${branch}`]);
    tip = ls.split(/\s+/)[0] ?? "";
  } catch (e) {
    cmd("warning", `could not query origin for ${branch}: ${(e as Error).message}`);
  }
  let openPr: { number: number; html_url: string } | undefined;
  if (tip) {
    // Without knowing whether a PR is open we could undo edits made in it, so stop instead.
    if (!token) {
      cmd("error", `${branch} already exists and there is no github-token to check for an open pull request.`);
      return 1;
    }
    const res = await api(env, token, "GET", `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&base=${encodeURIComponent(base)}`);
    if (res.status !== 200 || !Array.isArray(res.json)) {
      cmd("error", `Could not list pull requests for ${branch} (HTTP ${res.status}); nothing was pushed.`);
      return 1;
    }
    if (res.json.length) openPr = res.json[0] as typeof openPr;
  }
  if (tip) {
    git(cwd, ["fetch", "--no-tags", "--depth=1", "origin", `refs/heads/${branch}`]);
    if (openPr) {
      const sources = new Set(cfg.files.map((f) => toKey(cwd, f)));
      for (const p of paths) {
        if (sources.has(p)) continue; // the source always comes from the base branch
        try {
          git(cwd, ["cat-file", "-e", `${tip}:${p}`]);
          git(cwd, ["checkout", tip, "--", p]);
        } catch {
          // not in the PR branch
        }
      }
      process.stdout.write(`Continuing open PR #${openPr.number}\n`);
    }
  }

  let rep: TranslateReport;
  try {
    rep = await translate({
      config: cfg,
      cwd,
      env: providerEnv,
      log: (m) => process.stdout.write(`${m}\n`),
    });
  } catch (e) {
    cmd("error", (e as Error).message);
    return 1;
  }
  for (const r of rep.reports) {
    process.stdout.write(`${r.target}: ${r.status}, ${r.translated} translated, ${r.reused} reused${r.failed.length ? `, ${r.failed.length} failed` : ""}\n`);
    for (const f of r.failed) cmd("warning", `${f.section}: ${f.problems.join("; ")}`, `file=${r.target}`);
    if (r.status === "skipped" && r.note) cmd("warning", r.note, `file=${r.target}`);
  }
  for (const e of rep.errors) cmd("error", e);
  appendFile(env.GITHUB_STEP_SUMMARY, `### readme-polyglot\n\n${summaryTable(rep)}\n`);

  const existing = [...paths].filter((p) => fs.existsSync(path.join(cwd, p)));
  if (existing.length) git(cwd, ["add", "--", ...existing]);
  const tree = git(cwd, ["write-tree"]);
  const head = git(cwd, ["rev-parse", "HEAD"]);
  const headTree = git(cwd, ["rev-parse", "HEAD^{tree}"]);
  setOutput(env, "pr-url", openPr?.html_url ?? "");

  if (tree === headTree) {
    process.stdout.write("Translations are up to date; nothing to propose.\n");
    setOutput(env, "changed", "false");
    return rep.ok ? 0 : 1;
  }
  if (tip && git(cwd, ["rev-parse", `${tip}^{tree}`]) === tree) {
    process.stdout.write(`${branch} already has these translations.\n`);
    setOutput(env, "changed", "false");
    return rep.ok ? 0 : 1;
  }

  const message = input(env, "commit-message") || "docs: update README translations";
  const parents = tip ? ["-p", tip, "-p", head] : ["-p", head];
  const commit = git(cwd, ["commit-tree", tree, ...parents, "-m", message], BOT);
  git(cwd, ["push", "origin", `${commit}:refs/heads/${branch}`]);
  process.stdout.write(`Pushed ${commit.slice(0, 7)} to ${branch}\n`);
  setOutput(env, "changed", "true");
  setOutput(env, "branch", branch);

  if (!openPr) {
    if (!token) {
      cmd("warning", "No github-token, so no pull request was opened.");
      return rep.ok ? 0 : 1;
    }
    const title = input(env, "pr-title") || "docs: update README translations";
    const res = await api(env, token, "POST", `/repos/${repo}/pulls`, { title, head: branch, base, body: prBody(rep) });
    if (res.status === 201) {
      const pr = res.json as { number: number; html_url: string };
      process.stdout.write(`Opened PR #${pr.number}: ${pr.html_url}\n`);
      setOutput(env, "pr-url", pr.html_url);
    } else {
      const msg = (res.json as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      const hint = /not permitted to create/i.test(msg)
        ? ' Enable "Allow GitHub Actions to create and approve pull requests" in Settings > Actions > General.'
        : "";
      cmd("error", `Pushed ${branch} but could not open a pull request: ${msg}.${hint}`);
      return 1;
    }
  } else {
    process.stdout.write(`Updated PR #${openPr.number}: ${openPr.html_url}\n`);
  }
  return rep.ok ? 0 : 1;
}
