import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { check } from "../src/check.ts";
import { readLock } from "../src/lock.ts";
import { ProviderError } from "../src/providers.ts";
import { splitChunks, translate } from "../src/translate.ts";
import { SAMPLE, config, fakeProvider, read, tempDir, write } from "./helpers.ts";

async function firstRun(over = {}) {
  const dir = tempDir();
  write(dir, "README.md", SAMPLE);
  const provider = fakeProvider();
  const cfg = config(over);
  const rep = await translate({ config: cfg, cwd: dir, provider });
  return { dir, provider, cfg, rep };
}

describe("translate", () => {
  test("first run translates every section, inserts the language bar and writes the lockfile", async () => {
    const { dir, provider, rep } = await firstRun();
    expect(rep.ok).toBe(true);
    // 4 sections with words x 2 languages; the preamble holds only the bar
    expect(provider.calls.length).toBe(8);
    expect(rep.written.sort()).toEqual(["README.de.md", "README.md", "README.zh-CN.md", "readme-polyglot.lock.json"]);
    const src = read(dir, "README.md");
    expect(src.startsWith("**English** | [Deutsch](README.de.md) | [简体中文](README.zh-CN.md)\n\n# tiny-cli\n")).toBe(true);
    const de = read(dir, "README.de.md");
    expect(de.startsWith("[English](README.md) | **Deutsch** | [简体中文](README.zh-CN.md)\n\n# [de] tiny-cli\n")).toBe(true);
    expect(de).toContain("```bash\nnpm install -g tiny-cli\n```");
    expect(de).toContain("[de] A small tool that turns `input.txt` into pretty output. Read [the guide](docs/guide.md).");
    expect(de).toContain("| [de] Flag | [de] Meaning |\n| --- | --- |\n| `-q` | [de] Quiet mode |");
    const lock = readLock(path.join(dir, "readme-polyglot.lock.json"));
    expect(Object.keys(lock.files["README.md"]!)).toEqual(["de", "zh-CN"]);
    expect(lock.files["README.md"]!.de!.source.length).toBe(5);
    const de0 = rep.reports.find((r) => r.lang === "de")!;
    expect(de0).toMatchObject({ status: "written", translated: 4, reused: 0, copied: 1, failed: [] });
    expect(de0.spansVerified).toBeGreaterThan(5);
    expect(check({ config: config(), cwd: dir }).ok).toBe(true);
  });

  test("a second run with no changes makes no requests and writes nothing", async () => {
    const { dir, cfg } = await firstRun();
    const provider = fakeProvider();
    const rep = await translate({ config: cfg, cwd: dir, provider });
    expect(provider.calls.length).toBe(0);
    expect(rep.written).toEqual([]);
    expect(rep.reports.map((r) => r.status)).toEqual(["unchanged", "unchanged"]);
  });

  test("only the edited section is re-translated", async () => {
    const { dir, cfg } = await firstRun();
    const before = read(dir, "README.de.md");
    write(dir, "README.md", read(dir, "README.md").replace("to see every flag", "to list every flag"));
    expect(check({ config: cfg, cwd: dir }).checked.map((c) => c.status)).toEqual(["stale", "stale"]);
    const provider = fakeProvider();
    const rep = await translate({ config: cfg, cwd: dir, provider });
    expect(provider.calls.length).toBe(2);
    expect(rep.reports.map((r) => [r.translated, r.reused])).toEqual([
      [1, 4],
      [1, 4],
    ]);
    const after = read(dir, "README.de.md");
    expect(after).toContain("[de] Run `tiny --help` to list every flag.");
    // everything outside the edited section is byte-identical
    const cut = (s: string) => s.slice(0, s.indexOf("## [de] Usage"));
    expect(cut(after)).toBe(cut(before));
    expect(check({ config: cfg, cwd: dir }).ok).toBe(true);
  });

  test("hand edits to sections whose source did not change are kept", async () => {
    const { dir, cfg } = await firstRun();
    write(dir, "README.de.md", read(dir, "README.de.md").replace("[de] MIT", "MIT-Lizenz"));
    const res = check({ config: cfg, cwd: dir });
    expect(res.ok).toBe(true);
    expect(res.issues.find((i) => i.lang === "de")?.code).toBe("edited");
    write(dir, "README.md", read(dir, "README.md").replace("pretty output", "nice output"));
    const provider = fakeProvider();
    await translate({ config: cfg, cwd: dir, provider });
    expect(provider.calls.length).toBe(2);
    expect(read(dir, "README.de.md")).toContain("MIT-Lizenz");
  });

  test("reordered and deleted sections need no requests", async () => {
    const { dir, cfg } = await firstRun();
    const src = read(dir, "README.md");
    const install = src.slice(src.indexOf("## Install"), src.indexOf("## Usage"));
    const reordered = src.replace(install, "").replace("## License", `${install}## License`);
    write(dir, "README.md", reordered);
    const provider = fakeProvider();
    await translate({ config: cfg, cwd: dir, provider });
    expect(provider.calls.length).toBe(0);
    const de = read(dir, "README.de.md");
    expect(de.indexOf("## [de] Usage")).toBeLessThan(de.indexOf("## [de] Install"));
    write(dir, "README.md", reordered.replace(install, ""));
    await translate({ config: cfg, cwd: dir, provider });
    expect(provider.calls.length).toBe(0);
    expect(read(dir, "README.de.md")).not.toContain("Install");
    expect(check({ config: cfg, cwd: dir }).ok).toBe(true);
  });

  test("a dropped placeholder is retried with feedback", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const provider = fakeProvider();
    provider.hook = (req, attempt) => {
      if (attempt === 1 && req.messages[0]!.content.includes("## Usage")) {
        return { text: req.messages[0]!.content.replace(/⟦\d+⟧/, ""), truncated: false };
      }
      return undefined;
    };
    const rep = await translate({ config: config({ languages: ["de"] }), cwd: dir, provider });
    expect(rep.ok).toBe(true);
    expect(provider.calls.length).toBe(5);
    const retry = provider.calls.find((c) => c.messages.length === 3)!;
    expect(retry.messages[2]!.content).toContain("missing placeholder");
  });

  test("a section that keeps failing keeps the source text and stays stale", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const provider = fakeProvider();
    provider.hook = (req) =>
      req.messages[0]!.content.includes("## Usage") ? { text: "## Benutzung\n\nKaputt.", truncated: false } : undefined;
    const cfg = config({ languages: ["de"], retries: 1 });
    const rep = await translate({ config: cfg, cwd: dir, provider });
    expect(rep.ok).toBe(false);
    const de = rep.reports[0]!;
    expect(de.failed.map((f) => f.section)).toEqual(["## Usage"]);
    expect(de.failed[0]!.problems.join()).toContain("missing placeholder");
    expect(read(dir, "README.de.md")).toContain("## Usage\n\nRun `tiny --help` to see every flag.");
    expect(readLock(path.join(dir, "readme-polyglot.lock.json")).files["README.md"]!.de!.source).toContain(null);
    expect(check({ config: cfg, cwd: dir }).checked[0]!.status).toBe("failed");
    // next run retries only that section
    const ok = fakeProvider();
    await translate({ config: cfg, cwd: dir, provider: ok });
    expect(ok.calls.length).toBe(1);
    expect(check({ config: cfg, cwd: dir }).ok).toBe(true);
  });

  test("model wrapping (think blocks, outer fences) is cleaned", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const provider = fakeProvider();
    provider.hook = (req) => {
      const text = req.messages[0]!.content.replace(/^(#+ )/m, "$1[de] ");
      return { text: `<think>plan</think>\n\`\`\`markdown\n${text}\n\`\`\``, truncated: false };
    };
    const rep = await translate({ config: config({ languages: ["de"] }), cwd: dir, provider });
    expect(rep.ok).toBe(true);
    expect(read(dir, "README.de.md")).not.toContain("<think>");
    expect(read(dir, "README.de.md")).not.toContain("```markdown");
  });

  test("a truncated answer is split at a paragraph break and retried", async () => {
    const dir = tempDir();
    const long = `# Big\n\n${Array.from({ length: 6 }, (_, i) => `Paragraph ${i} with some words in it.`).join("\n\n")}\n`;
    write(dir, "README.md", long);
    const provider = fakeProvider();
    provider.hook = (req) => (req.messages[0]!.content.length > 120 ? { text: "partial", truncated: true } : undefined);
    const rep = await translate({ config: config({ languages: ["de"] }), cwd: dir, provider });
    expect(rep.ok).toBe(true);
    const de = read(dir, "README.de.md");
    for (let i = 0; i < 6; i++) expect(de).toContain(`[de] Paragraph ${i} with some words in it.`);
  });

  test("long sections are split into chunks at blank lines", () => {
    const text = ["aaaa", "bbbb", "cccc", "dddd"].join("\n\n");
    const chunks = splitChunks(text, 6);
    expect(chunks.map((c) => c.text)).toEqual(["aaaa", "bbbb", "cccc", "dddd"]);
    // short paragraphs are packed together up to the limit
    expect(splitChunks(text, 10).map((c) => c.text)).toEqual(["aaaa\n\nbbbb", "cccc\n\ndddd"]);
    expect(chunks.map((c) => c.text + c.sep).join("")).toBe(text);
    expect(splitChunks("aaaa\n\n    code-ish\n\nbbbb", 8).map((c) => c.text)).toEqual(["aaaa\n\n    code-ish", "bbbb"]);
  });

  test("glossary terms stay untranslated, and changing the glossary re-translates the sections that use them", async () => {
    const { dir, cfg } = await firstRun({ glossary: ["tiny-cli"] });
    expect(read(dir, "README.de.md")).toContain("# tiny-cli\n");
    expect(read(dir, "README.de.md")).not.toContain("[de] tiny-cli");
    const cfg2 = { ...cfg, glossary: ["tiny-cli", "pretty output"] };
    expect(check({ config: cfg2, cwd: dir }).checked[0]!.status).toBe("glossary");
    const provider = fakeProvider();
    await translate({ config: cfg2, cwd: dir, provider });
    expect(provider.calls.length).toBe(2);
  });

  test("an untracked existing translation is not overwritten without --adopt or --overwrite", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    write(dir, "README.de.md", "# tiny-cli auf Deutsch\n\nHandgemacht.\n");
    const cfg = config({ languages: ["de"] });
    const provider = fakeProvider();
    const rep = await translate({ config: cfg, cwd: dir, provider });
    expect(rep.ok).toBe(false);
    expect(rep.reports[0]!.status).toBe("skipped");
    expect(read(dir, "README.de.md")).toBe("# tiny-cli auf Deutsch\n\nHandgemacht.\n");
    expect(provider.calls.length).toBe(0);
    const adopt = await translate({ config: cfg, cwd: dir, provider, adopt: true });
    expect(adopt.reports[0]!.note).toContain("cannot adopt");
    const over = await translate({ config: cfg, cwd: dir, provider, overwrite: true });
    expect(over.ok).toBe(true);
    expect(read(dir, "README.de.md")).toContain("[de] tiny-cli");
  });

  test("--adopt keeps a matching hand-made translation as the baseline", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const handmade = SAMPLE.replace("A small tool", "Ein kleines Werkzeug").replace("## Usage", "## Verwendung");
    write(dir, "README.de.md", handmade);
    const cfg = config({ languages: ["de"], switcher: false });
    const provider = fakeProvider();
    const rep = await translate({ config: cfg, cwd: dir, provider, adopt: true });
    expect(rep.ok).toBe(true);
    expect(provider.calls.length).toBe(0);
    expect(read(dir, "README.de.md")).toBe(handmade);
    expect(check({ config: cfg, cwd: dir }).ok).toBe(true);
  });

  test("dry run sends nothing and writes nothing", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const provider = fakeProvider();
    const rep = await translate({ config: config(), cwd: dir, provider, dryRun: true });
    expect(provider.calls.length).toBe(0);
    expect(rep.written).toEqual([]);
    expect(fs.existsSync(path.join(dir, "README.de.md"))).toBe(false);
    expect(read(dir, "README.md")).toBe(SAMPLE);
    expect(rep.reports[0]).toMatchObject({ status: "planned", translated: 4, copied: 1 });
    expect(rep.reports[0]!.chars).toBeGreaterThan(100);
  });

  test("CRLF sources give CRLF translations with the same hashes", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE.replace(/\n/g, "\r\n"));
    const provider = fakeProvider();
    await translate({ config: config({ languages: ["de"] }), cwd: dir, provider });
    const de = read(dir, "README.de.md");
    expect(de.includes("\r\n")).toBe(true);
    expect(de.replace(/\r\n/g, "").includes("\n")).toBe(false);
    // converting the checkout to LF (as git does on Linux) changes nothing
    write(dir, "README.md", read(dir, "README.md").replace(/\r\n/g, "\n"));
    write(dir, "README.de.md", de.replace(/\r\n/g, "\n"));
    expect(check({ config: config({ languages: ["de"] }), cwd: dir }).ok).toBe(true);
  });

  test("a fatal provider error stops the run and writes nothing", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const provider = fakeProvider();
    provider.hook = () => {
      throw new ProviderError("HTTP 401 from api.example.com: invalid api key", 401);
    };
    await expect(translate({ config: config(), cwd: dir, provider })).rejects.toThrow("401");
    expect(fs.readdirSync(dir)).toEqual(["README.md"]);
  });

  test("adding a language makes check flag the old language bars", async () => {
    const { dir } = await firstRun();
    const res = check({ config: config({ languages: ["de", "zh-CN", "fr"] }), cwd: dir });
    expect(res.ok).toBe(false);
    const codes = res.issues.map((i) => `${i.lang ?? "-"}:${i.code}`);
    expect(codes).toContain("-:switcher");
    expect(codes).toContain("de:switcher");
    expect(codes).toContain("fr:missing");
  });

  test("check warns when code in an up-to-date translation was changed by hand", async () => {
    const { dir, cfg } = await firstRun();
    write(dir, "README.de.md", read(dir, "README.de.md").replace("npm install -g tiny-cli", "npm i -g tiny-cli"));
    const res = check({ config: cfg, cwd: dir });
    expect(res.ok).toBe(true);
    expect(res.issues.find((i) => i.code === "integrity")?.message).toContain("## Install");
    expect(check({ config: cfg, cwd: dir, strict: true }).ok).toBe(false);
  });
});
