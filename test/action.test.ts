import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { SAMPLE, tempDir, write } from "./helpers.ts";
import { type MockServer, startMock } from "./mock-llm.ts";
import { ACTION, cleanEnv, runNode } from "./process.ts";

const ID = {
  GIT_AUTHOR_NAME: "Test User",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test User",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "core.autocrlf=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...cleanEnv(), ...ID },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

interface GitHubMock {
  url: string;
  requests: { method: string; url: string; body: unknown; auth?: string }[];
  open: { number: number; html_url: string }[];
  close(): Promise<void>;
}

function startGitHub(): Promise<GitHubMock> {
  const state: GitHubMock = { url: "", requests: [], open: [], close: async () => {} };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      state.requests.push({ method: req.method!, url: req.url!, body, auth: req.headers.authorization });
      res.setHeader("content-type", "application/json");
      if (req.method === "GET" && req.url!.startsWith("/repos/acme/demo/pulls")) {
        res.end(JSON.stringify(state.open));
      } else if (req.method === "POST" && req.url === "/repos/acme/demo/pulls") {
        const pr = { number: 7, html_url: "https://github.com/acme/demo/pull/7" };
        state.open.push(pr);
        res.statusCode = 201;
        res.end(JSON.stringify(pr));
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({ message: "Not Found" }));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      state.close = () => new Promise((r) => server.close(() => r()));
      resolve(state);
    });
  });
}

let llm: MockServer;
let gh: GitHubMock;
let root: string;
let origin: string;

beforeAll(async () => {
  llm = await startMock();
  gh = await startGitHub();
  root = tempDir("rp-action-");
  origin = path.join(root, "origin.git");
  fs.mkdirSync(origin);
  git(origin, "init", "--bare");
  git(origin, "symbolic-ref", "HEAD", "refs/heads/main");
  const seed = path.join(root, "seed");
  fs.mkdirSync(seed);
  git(seed, "init");
  git(seed, "checkout", "-b", "main");
  write(seed, "README.md", SAMPLE);
  write(seed, ".readme-polyglot.json", JSON.stringify({ languages: ["de"], baseUrl: `${llm.url}/v1`, model: "mock", retryBaseMs: 1 }, null, 2));
  git(seed, "add", ".");
  git(seed, "commit", "-m", "init");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "origin", "main");
});

afterAll(async () => {
  await llm.close();
  await gh.close();
});

let n = 0;
async function runAction(inputs: Record<string, string> = {}) {
  const ws = path.join(root, `ws${n++}`);
  git(root, "clone", "-q", origin, ws);
  const outFile = path.join(root, `out${n}.txt`);
  const summary = path.join(root, `summary${n}.md`);
  const env = cleanEnv({
    ...ID,
    GITHUB_ACTIONS: "true",
    GITHUB_WORKSPACE: ws,
    GITHUB_REPOSITORY: "acme/demo",
    GITHUB_REF_NAME: "main",
    GITHUB_EVENT_NAME: "push",
    GITHUB_API_URL: gh.url,
    GITHUB_OUTPUT: outFile,
    GITHUB_STEP_SUMMARY: summary,
    "INPUT_GITHUB-TOKEN": "ghs_testtoken",
    "INPUT_API-KEY": "sk-secret-value",
    ...Object.fromEntries(Object.entries(inputs).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v])),
  });
  const run = await runNode(ACTION, [], ws, env);
  const outputs = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
  return { ...run, ws, outputs };
}

const tipOf = () => git(origin, "rev-parse", "refs/heads/readme-polyglot/main");
const showDe = (rev = "readme-polyglot/main") => git(origin, "show", `${rev}:README.de.md`);

describe("GitHub Action (node dist/action.js) with a local origin and a mock GitHub API", () => {
  test("first run pushes a bot branch and opens a pull request", async () => {
    const run = await runAction();
    expect(run.stdout).not.toContain("::error::");
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("::add-mask::sk-secret-value");
    expect(showDe()).toContain("# [de] tiny-cli");
    expect(git(origin, "show", "readme-polyglot/main:README.md")).toContain("**English** | [Deutsch](README.de.md)");
    expect(git(origin, "show", "readme-polyglot/main:readme-polyglot.lock.json")).toContain('"de"');
    const post = gh.requests.find((r) => r.method === "POST")!;
    expect(post.auth).toBe("Bearer ghs_testtoken");
    expect(post.body).toMatchObject({ head: "readme-polyglot/main", base: "main", title: "docs: update README translations" });
    expect((post.body as { body: string }).body).toContain("| README.de.md | written | 4 | 0 | 0 |");
    expect(run.outputs).toContain("https://github.com/acme/demo/pull/7");
    // main itself is untouched
    expect(git(origin, "log", "--format=%s", "main")).toBe("init");
    // the commit is by the bot
    expect(git(origin, "log", "-1", "--format=%an", "readme-polyglot/main")).toBe("github-actions[bot]");
  });

  test("a later run only moves the branch forward and keeps edits made in the open PR", async () => {
    const before = tipOf();
    // A reviewer fixes a translation in the PR branch.
    const reviewer = path.join(root, "reviewer");
    git(root, "clone", "-q", "-b", "readme-polyglot/main", origin, reviewer);
    write(reviewer, "README.de.md", fs.readFileSync(path.join(reviewer, "README.de.md"), "utf8").replace("[de] MIT", "MIT-Lizenz"));
    git(reviewer, "commit", "-am", "fix wording");
    git(reviewer, "push", "origin", "readme-polyglot/main");
    const reviewed = tipOf();
    // Meanwhile the README changes on main.
    const dev = path.join(root, "dev");
    git(root, "clone", "-q", origin, dev);
    write(dev, "README.md", fs.readFileSync(path.join(dev, "README.md"), "utf8").replace("pretty output", "nice output"));
    git(dev, "commit", "-am", "docs: wording");
    git(dev, "push", "origin", "main");

    llm.reset();
    const posts = gh.requests.filter((r) => r.method === "POST").length;
    const run = await runAction();
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("Continuing open PR #7");
    expect(llm.requests.length).toBe(1);
    const after = tipOf();
    expect(after).not.toBe(before);
    // fast-forward: the old tip is an ancestor of the new one, so no force-push happened
    git(origin, "merge-base", "--is-ancestor", reviewed, after);
    git(origin, "merge-base", "--is-ancestor", git(origin, "rev-parse", "main"), after);
    expect(showDe()).toContain("MIT-Lizenz");
    expect(showDe()).toContain("[de] A small tool that turns `input.txt` into nice output.");
    expect(gh.requests.filter((r) => r.method === "POST").length).toBe(posts);
  });

  test("a run with nothing new does not push", async () => {
    const before = tipOf();
    llm.reset();
    const run = await runAction();
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("already has these translations");
    expect(tipOf()).toBe(before);
    expect(llm.requests.length).toBe(0);
  });

  test("mode check fails on stale translations with an annotation", async () => {
    const run = await runAction({ mode: "check" });
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("::error file=README.de.md::README.de.md does not exist");
  });

  test("refuses to use the base branch as the translation branch", async () => {
    const before = git(origin, "rev-parse", "main");
    const run = await runAction({ branch: "main" });
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("must differ from the base branch");
    expect(git(origin, "rev-parse", "main")).toBe(before);
  });

  test("mode pr refuses to run on pull_request events", async () => {
    const ws = path.join(root, `ws${n++}`);
    git(root, "clone", "-q", origin, ws);
    const run = await runNode(ACTION, [], ws, cleanEnv({ GITHUB_WORKSPACE: ws, GITHUB_REPOSITORY: "acme/demo", GITHUB_REF_NAME: "1/merge", GITHUB_EVENT_NAME: "pull_request" }));
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("On pull requests use mode: check");
  });
});
