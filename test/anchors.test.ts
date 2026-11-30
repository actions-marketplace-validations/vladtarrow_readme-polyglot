import { describe, expect, test } from "bun:test";
import { check } from "../src/check.ts";
import { addAnchors, headingSlugs, linkedFragments, slugify, withoutOwnAnchor } from "../src/markdown/anchors.ts";
import { splitSections } from "../src/markdown/sections.ts";
import { translate } from "../src/translate.ts";
import { config, fakeProvider, read, tempDir, write } from "./helpers.ts";

describe("slugs", () => {
  test("follow GitHub's rules", () => {
    expect(slugify("Install")).toBe("install");
    expect(slugify("What is RAGFlow?")).toBe("what-is-ragflow");
    expect(slugify(" Latest Updates")).toBe("-latest-updates");
    expect(slugify("C++ & Rust: v2.0")).toBe("c--rust-v20");
    expect(slugify("__init__ hooks")).toBe("__init__-hooks");
    expect(slugify("安装 指南")).toBe("安装-指南");
  });

  test("repeated headings get -1, -2 and markup is ignored", () => {
    const s = splitSections("# T\n\n## Usage\n\n## Usage\n\n## `npm` and [docs](x.md)\n\n## 🔥 Hot **news**\n");
    expect(headingSlugs(s)).toEqual(["", "t", "usage", "usage-1", "npm-and-docs", "-hot-news"]);
  });

  test("finds fragments linked from links, reference definitions and href, but not from code", () => {
    const text = "- [Install](#install)\n- [Usage][u]\n<a href=\"#faq\">FAQ</a>\n\n[u]: #usage\n\n```md\n[x](#not-this)\n```\n`[y](#nor-this)`";
    expect([...linkedFragments(text)].sort()).toEqual(["faq", "install", "usage"]);
  });
});

describe("addAnchors", () => {
  const source = splitSections("# Tool\n\n- [Install](#install)\n\n## Install\n\nText\n\n## FAQ\n\nMore\n");
  const linked = linkedFragments("- [Install](#install)\n- [FAQ](#faq)");

  test("anchors translated headings that are linked, and only when the slug changed", () => {
    const bodies = ["", "# Werkzeug\n\n- [Installation](#install)", "## Installation\n\nText", "## FAQ\n\nMehr"];
    const out = addAnchors(bodies, source, linked);
    expect(out[2]).toBe('## Installation <a id="install"></a>\n\nText');
    expect(out[3]).toBe("## FAQ\n\nMehr");
    expect(out[1]).toBe(bodies[1]);
    // idempotent, and removable for comparisons
    expect(addAnchors(out, source, linked)).toEqual(out);
    expect(withoutOwnAnchor(out[2]!, source[2]!.body)).toBe(bodies[2]!);
  });

  test("an anchor the source heading has itself is left alone", () => {
    const src = splitSections('## Setup <a id="setup"></a>\n\nx\n');
    const out = addAnchors(['', '## Einrichtung <a id="setup"></a>\n\nx'], src, new Set(["setup"]));
    expect(out[1]).toBe('## Einrichtung <a id="setup"></a>\n\nx');
    expect(withoutOwnAnchor(out[1]!, src[1]!.body)).toBe(out[1]!);
  });
});

describe("table of contents through translate", () => {
  test("TOC links keep working in translations and check stays clean", async () => {
    const dir = tempDir();
    write(dir, "README.md", "# Tool\n\n- [Install](#install)\n- [Usage](#usage)\n\n## Install\n\nRun it.\n\n## Usage\n\nUse it.\n");
    const cfg = config({ languages: ["de"] });
    await translate({ config: cfg, cwd: dir, provider: fakeProvider() });
    const de = read(dir, "README.de.md");
    expect(de).toContain('## [de] Install <a id="install"></a>');
    expect(de).toContain('## [de] Usage <a id="usage"></a>');
    expect(de).toContain("- [de] [Install](#install)");
    const res = check({ config: cfg, cwd: dir, strict: true });
    expect(res.issues).toEqual([]);
    // a second run changes nothing
    const again = await translate({ config: cfg, cwd: dir, provider: fakeProvider() });
    expect(again.written).toEqual([]);
  });
});
