import { describe, expect, test } from "bun:test";
import { findSwitcher, isSwitcherLine, renderSwitcher, stripSwitcher, upsertSwitcher } from "../src/switcher.ts";

const entries = [
  { lang: "en", file: "README.md" },
  { lang: "zh-CN", file: "README.zh-CN.md" },
  { lang: "es", file: "README.es.md" },
  { lang: "de", file: "README.de.md" },
  { lang: "fr", file: "README.fr.md" },
  { lang: "it", file: "README.it.md" },
  { lang: "pt-BR", file: "README.pt-BR.md" },
];

describe("renderSwitcher", () => {
  test("bolds the current language and links the others", () => {
    expect(renderSwitcher({ entries, current: "en" })).toBe(
      "**English** | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)",
    );
    expect(renderSwitcher({ entries, current: "de" })).toContain("[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | **Deutsch**");
  });

  test("labels can be overridden", () => {
    expect(renderSwitcher({ entries: entries.slice(0, 2), current: "en", labels: { "zh-CN": "中文" } })).toBe("**English** | [中文](README.zh-CN.md)");
  });

  test("links are relative to the file's folder", () => {
    const nested = [
      { lang: "en", file: "docs/guide.md" },
      { lang: "ja", file: "docs/guide.ja.md" },
    ];
    expect(renderSwitcher({ entries: nested, current: "ja" })).toBe("[English](guide.md) | **日本語**");
  });
});

describe("isSwitcherLine", () => {
  test("recognises bars in the common formats", () => {
    expect(isSwitcherLine(renderSwitcher({ entries, current: "en" }))).toBe(true);
    expect(isSwitcherLine(renderSwitcher({ entries, current: "it" }))).toBe(true);
    expect(isSwitcherLine("[English](./README.md) · [简体中文](./README.zh-CN.md)")).toBe(true);
    expect(isSwitcherLine("**[English](README.md)** | [日本語](README.ja.md)")).toBe(true);
    // two languages: the translation only links back to README.md
    expect(isSwitcherLine("[English](README.md) | **Deutsch**")).toBe(true);
  });

  test("ignores ordinary navigation lines", () => {
    expect(isSwitcherLine("[Docs](docs/index.md) | [API](api.md)")).toBe(false);
    expect(isSwitcherLine("**Note** | [Guide](guide.md)")).toBe(false);
    expect(isSwitcherLine("[Home](https://example.com/README.de.md) | [Other](https://x.example/README.fr.md)")).toBe(false);
    expect(isSwitcherLine("Read [English](README.md) or [Deutsch](README.de.md) here")).toBe(false);
  });

  test("a bar inside a code block is not a bar", () => {
    const lines = ["```md", "**English** | [Deutsch](README.de.md)", "```", "", "Text"];
    expect(findSwitcher(lines)).toBe(-1);
  });
});

describe("upsertSwitcher", () => {
  const bar = renderSwitcher({ entries, current: "en" });

  test("inserts at the top, after front matter, with one blank line", () => {
    expect(upsertSwitcher("# Title\n", bar, true).text).toBe(`${bar}\n\n# Title\n`);
    expect(upsertSwitcher("\n\n# Title\n", bar, true).text).toBe(`${bar}\n\n# Title\n`);
    expect(upsertSwitcher("---\ntitle: x\n---\n# Title\n", bar, true).text).toBe(`---\ntitle: x\n---\n\n${bar}\n\n# Title\n`);
  });

  test("updates an existing bar in place and is idempotent", () => {
    const old = "<p>logo</p>\n\n**English** | [Deutsch](README.de.md)\n\n# Title\n";
    const once = upsertSwitcher(old, bar, true);
    expect(once.action).toBe("updated");
    expect(once.text).toBe(`<p>logo</p>\n\n${bar}\n\n# Title\n`);
    const twice = upsertSwitcher(once.text, bar, true);
    expect(twice).toEqual({ text: once.text, changed: false, action: "unchanged" });
  });

  test("does not insert when insert is false", () => {
    expect(upsertSwitcher("# Title\n", bar, false)).toEqual({ text: "# Title\n", changed: false, action: "absent" });
  });

  test("stripSwitcher removes the bar and one blank line", () => {
    expect(stripSwitcher(`${bar}\n\n# Title`)).toBe("# Title");
    expect(stripSwitcher("# Title")).toBe("# Title");
  });
});
