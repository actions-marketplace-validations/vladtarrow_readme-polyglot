import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
  checkStructure,
  cleanOutput,
  collectReferenceLabels,
  hasTranslatableText,
  protect,
  protectedSpans,
  restore,
  verifySpans,
} from "../src/markdown/protect.ts";
import { scan } from "../src/markdown/scan.ts";
import { hashBody, joinSections, normalizeText, parseDoc, splitSections } from "../src/markdown/sections.ts";

const tricky = fs.readFileSync(path.join(import.meta.dir, "fixtures", "tricky.md"), "utf8");
const lf = normalizeText(tricky).text;

describe("scan", () => {
  test("finds fences, comments, raw html, math, indented code and front matter", () => {
    const lines = lf.split("\n");
    const kinds = scan(lines, { frontMatter: true }).map((r) => `${r.kind}:${lines[r.start]!.trim().slice(0, 14)}`);
    expect(kinds).toEqual([
      "frontmatter:---",
      "fence:```bash",
      "fence:~~~powershell",
      "fence:```sh",
      "indented:indented code ",
      "comment:<!-- maintaine",
      "math:$$",
    ]);
  });

  test("list continuation is not indented code", () => {
    const lines = "1. Download the archive.\n\n    It contains a README.\n\n2. Run it".split("\n");
    expect(scan(lines)).toEqual([]);
  });

  test("an unclosed fence runs to the end", () => {
    const lines = "text\n```js\nconst a = 1;\n# not a heading".split("\n");
    expect(scan(lines)).toEqual([{ kind: "fence", start: 1, end: 3 }]);
  });

  test("a longer fence is only closed by a fence at least as long", () => {
    const lines = "````md\n```js\nx\n```\n````\nafter".split("\n");
    expect(scan(lines)).toEqual([{ kind: "fence", start: 0, end: 4 }]);
  });

  test("<!-- inside inline code does not open a comment", () => {
    const lines = "Use `<!--` to start a comment.\n## Next".split("\n");
    expect(scan(lines)).toEqual([]);
  });
});

describe("sections", () => {
  test("splits at headings outside code and comments, and joins back exactly", () => {
    const sections = splitSections(lf);
    expect(sections.map((s) => s.heading)).toEqual(["", "tiny-cli", "Install", "Usage", "Escapes and HTML"]);
    expect(sections.map((s) => s.level)).toEqual([0, 1, 2, 2, 3]);
    expect(joinSections(sections)).toBe(lf);
  });

  test("a document that starts with a heading gets an empty preamble", () => {
    const s = splitSections("# Title\n\nText\n");
    expect(s.length).toBe(2);
    expect(s[0]!.body).toBe("");
    expect(joinSections(s)).toBe("# Title\n\nText\n");
  });

  test("hashes ignore CRLF vs LF and trailing blank lines", () => {
    const a = parseDoc("# A\n\nhello\n\n\n## B\nworld\n").sections.map((s) => s.hash);
    const b = parseDoc("# A\r\n\r\nhello\r\n## B\r\nworld").sections.map((s) => s.hash);
    expect(a).toEqual(b);
  });

  test("hashes ignore the language bar", () => {
    const bar = "**English** | [Deutsch](README.de.md) | [Español](README.es.md)";
    expect(hashBody(`${bar}\n\nIntro text`)).toBe(hashBody("Intro text"));
    expect(hashBody(bar)).toBe(hashBody(""));
    expect(hashBody("# T\n\n" + bar + "\n\nIntro")).toBe(hashBody("# T\n\nIntro"));
  });

  test("a changed section changes only its own hash", () => {
    const before = splitSections(lf).map((s) => s.hash);
    const after = splitSections(lf.replace("Quiet mode", "Silent mode")).map((s) => s.hash);
    const changed = before.map((h, i) => (h === after[i] ? "" : String(i))).filter(Boolean);
    expect(changed).toEqual(["3"]);
  });

  test("detects CRLF and BOM", () => {
    const n = normalizeText("﻿# A\r\nb\r\n");
    expect(n).toEqual({ text: "# A\nb\n", eol: "\r\n", bom: true });
  });
});

describe("protect", () => {
  const refs = collectReferenceLabels(lf);
  const sections = splitSections(lf);

  test("round trip is lossless for every section", () => {
    for (const s of sections) {
      const p = protect(s.body, { frontMatter: s.index === 0, glossary: ["tiny-cli"], referenceLabels: refs });
      expect(restore(p.text, p)).toBe(s.body);
    }
  });

  test("protected text keeps prose and hides code, links and markup", () => {
    const usage = sections[3]!;
    const p = protect(usage.body, { referenceLabels: refs });
    expect(p.text).toContain("## Usage");
    expect(p.text).toContain("Quiet mode");
    expect(p.text).toContain("Write docs");
    expect(p.text).not.toContain("--output");
    expect(p.text).not.toContain("indented code block");
    expect(p.text).not.toContain("mc^2");
    expect(p.kinds).toContain("tablerule");
    expect(p.kinds).toContain("task");
    expect(p.kinds).toContain("indented");
    expect(p.kinds).toContain("math");
    // $5 or $10 is a price, not math
    expect(p.text).toContain("$5 or $10");
  });

  test("badges and images are protected whole; link text stays translatable", () => {
    const s = sections[1]!;
    const p = protect(s.body, { referenceLabels: refs });
    const badges = p.spans.filter((_, i) => p.kinds[i] === "badge");
    expect(badges).toEqual([
      "[![CI](https://github.com/acme/tiny-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/acme/tiny-cli/actions/workflows/ci.yml)",
      "[![npm][npm-badge]][npm]",
    ]);
    expect(p.spans).toContain("![License](https://img.shields.io/badge/license-MIT-blue)");
    expect(p.text).toContain("[the guide]⟦");
    expect(p.spans).toContain('(docs/guide.md "Guide")');
    expect(p.text).toContain("[FAQ]⟦");
    expect(p.spans).toContain("[faq]");
    expect(p.spans).toContain("https://example.com/tiny_(cli)");
    expect(p.kinds).toContain("alert");
    expect(p.spans).toContain("[!WARNING]");
    expect(p.spans).toContain(":warning:");
    expect(p.spans).toContain("&mdash;");
    expect(p.spans).toContain("[^1]");
  });

  test("escapes, kbd, autolinks and display math", () => {
    const s = sections[4]!;
    const p = protect(s.body, { referenceLabels: refs });
    expect(p.spans).toContain("\\*");
    expect(p.spans).toContain("<kbd>");
    expect(p.spans).toContain("<hello@example.com>");
    expect(p.spans).toContain("<https://example.com>");
    expect(p.kinds).toContain("math");
    expect(p.kinds).toContain("refdef");
    expect(p.text).toContain("literal stars");
    expect(p.text).toContain("Ctrl");
  });

  test("glossary terms are whole words and case-sensitive", () => {
    const p = protect("tiny-cli beats tiny-clio and Tiny-cli; tiny-cli's docs.", { glossary: ["tiny-cli"] });
    expect(p.text).toBe("⟦0⟧ beats tiny-clio and Tiny-cli; ⟦1⟧'s docs.");
  });

  test("the longest glossary term wins", () => {
    const p = protect("Use GitHub Actions on GitHub.", { glossary: ["GitHub", "GitHub Actions"] });
    expect(p.spans).toEqual(["GitHub Actions", "GitHub"]);
  });

  test("placeholder brackets that already occur in the text are avoided", () => {
    const p = protect("Math uses ⟦x⟧ brackets and `code`.");
    expect(p.open).toBe("⟪");
    expect(p.text).toBe("Math uses ⟦x⟧ brackets and ⟪0⟫.");
  });

  test("code spans with longer backtick runs", () => {
    const p = protect("Use ``a ` b`` and ` `` ` here, but ` alone is text.");
    expect(p.spans).toEqual(["``a ` b``", "` `` `"]);
    expect(p.text).toBe("Use ⟦0⟧ and ⟦1⟧ here, but ` alone is text.");
  });

  test("inline code inside link text is protected", () => {
    const p = protect("See [`npm i` docs](https://docs.npmjs.com).");
    expect(p.text).toBe("See [⟦0⟧ docs]⟦1⟧.");
    expect(restore(p.text, p)).toBe("See [`npm i` docs](https://docs.npmjs.com).");
  });

  test("a bare URL in link text stops at the bracket", () => {
    const p = protect("[https://a.example](https://a.example) end");
    expect(p.spans).toEqual(["https://a.example", "(https://a.example)"]);
  });

  test("multi-line HTML tags and <code> elements", () => {
    const p = protect('<img\n  src="a.png"\n  alt="x">\nText <code>a < b</code> more');
    expect(p.text).toBe("⟦0⟧\nText ⟦1⟧ more");
  });

  test("hasTranslatableText is false for code-only sections", () => {
    expect(hasTranslatableText(protect("```js\nx\n```"))).toBe(false);
    expect(hasTranslatableText(protect("## `api`"))).toBe(false);
    expect(hasTranslatableText(protect("## API"))).toBe(true);
  });
});

describe("output checks", () => {
  const p = protect("## Install\n\nRun `npm i` and open [docs](https://x.example).\n\n| A | B |\n| - | - |\n| `x` | y |");

  test("accepts a faithful answer", () => {
    const out = p.text.replace("Install", "Installieren").replace("Run", "Führe").replace("and open", "aus und öffne");
    expect(checkStructure(p.text, out, p)).toEqual([]);
    const restored = restore(out, p);
    expect(verifySpans(restore(p.text, p), restored)).toEqual([]);
  });

  test("reports missing, duplicated and invented placeholders", () => {
    expect(checkStructure(p.text, p.text.replace("⟦0⟧", ""), p)[0]).toContain("missing placeholder(s) ⟦0⟧");
    expect(checkStructure(p.text, `${p.text} ⟦0⟧`, p)[0]).toContain("too often or invented: ⟦0⟧");
    expect(checkStructure(p.text, `${p.text} ⟦99⟧`, p)[0]).toContain("⟦99⟧");
  });

  test("reports changed headings and tables", () => {
    expect(checkStructure(p.text, p.text.replace("## Install", "### Install"), p).join()).toContain("headings changed");
    expect(checkStructure(p.text, p.text.replace("| y |", "| y | z |"), p).join()).toContain("table rows changed");
  });

  test("verification rejects new links, code or markup", () => {
    const src = "Read the docs.";
    expect(verifySpans(src, "Lies die Doku: https://evil.example.com")[0]).toContain("new code, link or markup added");
    expect(verifySpans(src, "Lies die `Doku`.")[0]).toContain("new code, link or markup added");
    expect(verifySpans("Run `a`.", "Starte `b`.").join()).toContain("lost or changed");
  });

  test("cleanOutput removes think blocks, an outer fence and token spacing", () => {
    expect(cleanOutput("<think>hmm</think>\n\nHallo ⟦ 0 ⟧", p)).toBe("Hallo ⟦0⟧");
    expect(cleanOutput("```markdown\n## Hallo\n```", p)).toBe("## Hallo");
  });

  test("restore spaces bare URLs away from CJK text so they stay links", () => {
    const q = protect("Visit https://example.com for more.");
    const out = "访问⟦0⟧了解更多。";
    expect(restore(out, q)).toBe("访问 https://example.com 了解更多。");
    expect(verifySpans("Visit https://example.com for more.", restore(out, q))).toEqual([]);
  });

  test("protectedSpans counts language bars but not their links, and ignores glossary terms", () => {
    const a = protectedSpans("**English** | [Deutsch](README.de.md)\n\ntiny-cli `x`", { glossary: ["tiny-cli"] });
    const b = protectedSpans("[English](README.md) | **Deutsch**\n\ntiny-cli `x`", { glossary: ["tiny-cli"] });
    expect(a).toEqual(["<language bar>", "`x`"]);
    expect(b).toEqual(a);
  });
});
