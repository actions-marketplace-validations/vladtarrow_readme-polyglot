import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "../src/cli.ts";
import { VERSION } from "../src/version.ts";
import { SAMPLE, read, tempDir, write } from "./helpers.ts";
import { type MockServer, startMock } from "./mock-llm.ts";
import { CLI, ROOT, cleanEnv, runNode } from "./process.ts";

let mock: MockServer;
beforeAll(async () => {
  mock = await startMock();
});
afterAll(async () => {
  await mock.close();
});

function project(readme: string, over: Record<string, unknown> = {}): string {
  const dir = tempDir("rp-cli-");
  write(dir, "README.md", readme);
  write(
    dir,
    ".readme-polyglot.json",
    JSON.stringify({ languages: ["de", "zh-CN"], baseUrl: `${mock.url}/v1`, model: "mock", retryBaseMs: 1, ...over }, null, 2),
  );
  return dir;
}

const cli = (dir: string, ...args: string[]) => runNode(CLI, args, dir, cleanEnv());

describe("bundled CLI (node dist/cli.js) end to end against the mock LLM", () => {
  test("translate, check, edit one section, check fails, translate re-sends only that section", async () => {
    mock.setMode("ok");
    mock.reset();
    const dir = project(SAMPLE);

    const first = await cli(dir, "translate");
    expect(first.stderr).not.toContain("readme-polyglot:");
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("4 translated, 0 reused, 1 copied");
    expect(mock.requests.length).toBe(8);
    expect(read(dir, "README.zh-CN.md")).toContain("# [zh-CN] tiny-cli");

    expect((await cli(dir, "check")).code).toBe(0);

    write(dir, "README.md", read(dir, "README.md").replace("Quiet mode", "Silent mode"));
    const stale = await cli(dir, "check");
    expect(stale.code).toBe(1);
    expect(stale.stdout).toContain('stale: 1 section(s) new or changed: "## Usage"');

    mock.reset();
    const second = await cli(dir, "translate");
    expect(second.code).toBe(0);
    expect(second.stdout).toContain("1 translated, 4 reused");
    expect(mock.requests.length).toBe(2);
    expect((await cli(dir, "check")).code).toBe(0);
  });

  test("the tricky fixture survives a full round trip with every protected span intact", async () => {
    mock.setMode("ok");
    const fixture = fs.readFileSync(path.join(ROOT, "test", "fixtures", "tricky.md"), "utf8");
    const dir = project(fixture, { glossary: ["tiny-cli"] });
    const run = await cli(dir, "translate");
    expect(run.code).toBe(0);
    const res = await cli(dir, "check", "--strict", "--json");
    expect(res.code).toBe(0);
    const parsed = JSON.parse(res.stdout) as { issues: { code: string }[] };
    expect(parsed.issues.filter((i) => i.code === "integrity")).toEqual([]);
    const de = read(dir, "README.de.md");
    expect(de.startsWith("---\ntitle: Tricky README\ntags: [docs, i18n]\n---\n\n[English](README.md) | **Deutsch**")).toBe(true);
    expect(de).toContain("# tiny-cli\n");
    expect(de).toContain("```bash\nnpm install -g tiny-cli\n# this is a comment, not a heading\n```");
    expect(de).toContain("> [!WARNING]\n> [de] Version 2 renames `--out` to `--output` :warning: &mdash; see [^1].");
  });

  test("a model that drops a placeholder once is retried and the run still succeeds", async () => {
    mock.setMode("drop-once");
    mock.reset();
    const dir = project(SAMPLE, { languages: ["de"] });
    const run = await cli(dir, "translate");
    expect(run.code).toBe(0);
    expect(mock.requests.length).toBeGreaterThan(4);
    expect((await cli(dir, "check")).code).toBe(0);
    mock.setMode("ok");
  });

  test("a model that adds a link is rejected; the section keeps the source text and the run exits 1", async () => {
    mock.setMode("add-link");
    const dir = project("# Hello\n\nSome words.\n", { languages: ["de"], retries: 1 });
    const run = await cli(dir, "translate");
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("new code, link or markup added");
    expect(read(dir, "README.de.md")).not.toContain("evil.example.com");
    mock.setMode("ok");
  });

  test("--dry-run needs no model, makes no requests and writes nothing", async () => {
    mock.reset();
    const dir = project(SAMPLE, { model: undefined });
    const run = await cli(dir, "translate", "--dry-run");
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("5 to translate, 0 reused");
    expect(mock.requests.length).toBe(0);
    expect(fs.readdirSync(dir).sort()).toEqual([".readme-polyglot.json", "README.md"]);
  });

  test("errors: unknown option, missing model, bad language", async () => {
    const dir = project(SAMPLE, { model: undefined });
    expect((await cli(dir, "translate", "--bogus")).code).toBe(2);
    const noModel = await cli(dir, "translate");
    expect(noModel.code).toBe(2);
    expect(noModel.stderr).toContain("No model set");
    const badLang = await cli(dir, "check", "--to", "de,not a lang");
    expect(badLang.code).toBe(2);
    expect(badLang.stderr).toContain("Invalid language code");
  });

  test("switcher inserts and updates the language bar in every file", async () => {
    const dir = project(SAMPLE);
    write(dir, "README.de.md", "# tiny-cli\n\nDeutsch.\n");
    const run = await cli(dir, "switcher", "--to", "de,fr");
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("inserted  README.md");
    expect(run.stdout).toContain("inserted  README.de.md");
    expect(run.stdout).toContain("missing   README.fr.md");
    expect(read(dir, "README.de.md").split("\n")[0]).toBe("[English](README.md) | **Deutsch** | [Français](README.fr.md)");
    const again = await cli(dir, "switcher", "--to", "de,fr");
    expect(again.stdout).toContain("unchanged README.md");
  });

  test("--version matches package.json", async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
    const run = await runNode(CLI, ["--version"], ROOT, cleanEnv());
    expect(run.stdout.trim()).toBe(pkg.version);
  });
});

describe("argument parsing", () => {
  test("flags, values and files", () => {
    expect(parseArgs(["translate", "README.md", "--to=de,fr", "--model", "m", "--dry-run", "-q"])).toEqual({
      command: "translate",
      files: ["README.md"],
      flags: { to: "de,fr", model: "m", "dry-run": true, quiet: true },
    });
    expect(() => parseArgs(["translate", "--model"])).toThrow("needs a value");
    expect(() => parseArgs(["translate", "--nope"])).toThrow("unknown option");
  });
});
