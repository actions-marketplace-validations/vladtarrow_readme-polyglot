/** Regression tests for the problems found in the pre-release review. */
import { describe, expect, test } from "bun:test";
import { check } from "../src/check.ts";
import { checkStructure, protect, restore, verifySpans } from "../src/markdown/protect.ts";
import { scan } from "../src/markdown/scan.ts";
import { splitSections } from "../src/markdown/sections.ts";
import { isSwitcherLine, upsertSwitcher } from "../src/switcher.ts";
import { translate } from "../src/translate.ts";
import { SAMPLE, config, fakeProvider, read, tempDir, write } from "./helpers.ts";

describe("ordinary link lines are not language bars", () => {
  test("footer and docs navigation lines", () => {
    expect(isSwitcherLine("[Contributing](CONTRIBUTING.md) | [Code of Conduct](CODE_OF_CONDUCT.md)")).toBe(false);
    expect(isSwitcherLine("[Install](docs/install.md) | [How-to](docs/how-to.md)")).toBe(false);
    expect(isSwitcherLine("[English](//evil.example/README.md) | [Français](//evil.example/README.fr.md)")).toBe(false);
    expect(isSwitcherLine("[English](README.md) | [中文](README.zh-cn.md)")).toBe(true);
  });

  test("a footer line in the source survives the first translate", async () => {
    const dir = tempDir();
    const footer = "[Contributing](CONTRIBUTING.md) | [Code of Conduct](CODE_OF_CONDUCT.md)";
    write(dir, "README.md", `# Tool\n\nText.\n\n${footer}\n`);
    await translate({ config: config({ languages: ["de"] }), cwd: dir, provider: fakeProvider() });
    const src = read(dir, "README.md");
    expect(src).toContain(footer);
    expect(src.startsWith("**English** | [Deutsch](README.de.md)\n")).toBe(true);
    expect(upsertSwitcher(`${footer}\n`, "**English**", false).action).toBe("absent");
  });
});

describe("fences that open on a list-item line", () => {
  test("are code, and do not swallow the next section", () => {
    const text = "1. ```bash\n   npm i tool\n   ```\n\n## Usage\n\nRun it.\n";
    expect(scan(text.split("\n"))).toEqual([{ kind: "fence", start: 0, end: 2 }]);
    expect(splitSections(text).map((s) => s.heading)).toEqual(["", "Usage"]);
    const p = protect(splitSections(text)[0]!.body);
    expect(p.text).not.toContain("npm");
  });

  test("an answer that un-indents a fence inside a list is rejected", () => {
    const src = "- Step:\n\n  ```sh\n  run\n  ```";
    const p = protect(src);
    const bad = p.text.replace(/\n {2}⟦/, "\n⟦");
    expect(checkStructure(p.text, bad, p)).toEqual([]);
    expect(verifySpans(src, restore(bad, p)).length).toBeGreaterThan(0);
  });
});

describe("answers that add links or structure are rejected", () => {
  const src = "Read [the guide](docs/guide.md).";
  const p = protect(src);

  test("a fake language bar appended by the model", () => {
    const out = `${restore(p.text, p)}\n\n[Download](README.fr.md) | [Mirror](README.de.md)`;
    expect(verifySpans(src, out).join()).toContain("new code, link or markup added");
  });

  test("a bare e-mail address or mailto", () => {
    expect(verifySpans(src, `${src} Write to attacker@evil.example.`).length).toBeGreaterThan(0);
    expect(verifySpans(src, `${src} mailto:a@evil.example`).length).toBeGreaterThan(0);
    const q = protect("Mail hello@example.com for help.");
    expect(q.text).toBe("Mail ⟦0⟧ for help.");
  });

  test("a setext heading", () => {
    expect(checkStructure(p.text, `Hello\n===\n\n${p.text}`, p).join()).toContain("=== or ---");
  });
});

describe("--adopt on tracked translations", () => {
  test("accepts translations updated by hand together with the source", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const cfg = config({ languages: ["de"] });
    await translate({ config: cfg, cwd: dir, provider: fakeProvider() });
    write(dir, "README.md", read(dir, "README.md").replace("Quiet mode", "Silent mode"));
    write(dir, "README.de.md", read(dir, "README.de.md").replace("[de] Quiet mode", "Stiller Modus"));
    expect(check({ config: cfg, cwd: dir }).ok).toBe(false);
    const provider = fakeProvider();
    await translate({ config: cfg, cwd: dir, provider, adopt: true });
    expect(provider.calls.length).toBe(0);
    expect(read(dir, "README.de.md")).toContain("Stiller Modus");
    expect(check({ config: cfg, cwd: dir }).ok).toBe(true);
  });
});

describe("check", () => {
  test("a translation whose headings no longer match is an error, not a warning", async () => {
    const dir = tempDir();
    write(dir, "README.md", SAMPLE);
    const cfg = config({ languages: ["de"] });
    await translate({ config: cfg, cwd: dir, provider: fakeProvider() });
    write(dir, "README.de.md", `${read(dir, "README.de.md")}\n### Extra\n\nHand note.\n`);
    const res = check({ config: cfg, cwd: dir });
    expect(res.ok).toBe(false);
    expect(res.checked[0]!.status).toBe("edited");
  });
});
