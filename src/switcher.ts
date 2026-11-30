import path from "node:path";
import { KNOWN_LABELS, nativeName } from "./languages.ts";
import { regionMask, scan } from "./markdown/scan.ts";

/**
 * The language bar: one line such as
 *   **English** | [简体中文](README.zh-CN.md) | [Español](README.es.md)
 * The current file's language is bold; every other language links to its file.
 */

const TOKEN = String.raw`(?:\*\*\[[^\]\n]+\]\([^)\s]+\)\*\*|\*\*[^*|\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))`;
const SWITCHER_RE = new RegExp(String.raw`^\s*${TOKEN}(?:\s*[|·•]\s*${TOKEN})+\s*$`);
const LINK_TARGET = /\]\(([^)\s]+)\)/g;
/** README.de.md, README-zh-CN.md, README_pt_BR.md: stem, language suffix, extension. */
const LANG_FILE = /^(.*?)[._-]([a-z]{2,3}(?:[-_](?:[A-Za-z]{2}|[A-Z][a-z]{3}|\d{3}))?)\.(md|markdown|mdx)$/;
const PLAIN_FILE = /^(.*)\.(md|markdown|mdx)$/i;

/** The file stem without a language suffix: "docs/README.de.md" -> "docs/README". */
function stemOf(target: string): { stem: string; lang: boolean } {
  const t = target.replace(/#.*$/, "").replace(/^\.\//, "");
  const m = LANG_FILE.exec(t);
  if (m) return { stem: m[1]!.toLowerCase(), lang: true };
  return { stem: (PLAIN_FILE.exec(t)?.[1] ?? t).toLowerCase(), lang: false };
}
/** Token labels: **Label**, **[Label](x)** or [Label](x). */
const LABEL = /\*\*\[([^\]\n]+)\]\([^)\s]+\)\*\*|\*\*([^*|\n]+)\*\*|\[([^\]\n]+)\]\(/g;
const MD_FILE = /\.(?:md|markdown|mdx)(?:#[^)\s]*)?$/i;

/** True when the line looks like a language bar that links to sibling translations. */
export function isSwitcherLine(line: string): boolean {
  if (!SWITCHER_RE.test(line)) return false;
  const targets = [...line.matchAll(LINK_TARGET)].map((m) => m[1]!);
  if (targets.length === 0) return false;
  // Relative links to Markdown files only (no scheme, no //host, no absolute path).
  if (!targets.every((t) => MD_FILE.test(t) && !/^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(t))) return false;
  // Every link must point at a variant of the same file: README.md, README.de.md, README.zh-CN.md...
  const stems = targets.map(stemOf);
  if (new Set(stems.map((s) => s.stem)).size !== 1) return false;
  const labels = [...line.matchAll(LABEL)].map((m) => (m[1] ?? m[2] ?? m[3] ?? "").trim());
  if (stems.some((s) => s.lang) && targets.length >= 2) return true;
  // One link (two-language setup, or a bar with one translation): require a known language label.
  return labels.some((l) => KNOWN_LABELS.has(l));
}

/** Index of the first language-bar line outside code blocks, or -1. */
export function findSwitcher(lines: string[]): number {
  const mask = regionMask(lines.length, scan(lines, { frontMatter: true }));
  for (let i = 0; i < lines.length; i++) {
    if (!mask[i] && isSwitcherLine(lines[i]!)) return i;
  }
  return -1;
}

export interface SwitcherEntry {
  lang: string;
  /** Path of the file for this language (any form; only the relative location matters). */
  file: string;
}

export interface SwitcherOptions {
  /** Every language in display order, the source language first. */
  entries: SwitcherEntry[];
  /** Language of the file the bar is written into. */
  current: string;
  labels?: Record<string, string>;
  separator?: string;
}

export function renderSwitcher(opts: SwitcherOptions): string {
  const sep = opts.separator ?? " | ";
  const here = opts.entries.find((e) => e.lang === opts.current);
  const fromDir = here ? path.posix.dirname(toPosix(here.file)) : ".";
  return opts.entries
    .map((e) => {
      const label = nativeName(e.lang, opts.labels);
      if (e.lang === opts.current) return `**${label}**`;
      const rel = path.posix.relative(fromDir, toPosix(e.file)) || path.posix.basename(toPosix(e.file));
      return `[${label}](${encodeLinkPath(rel)})`;
    })
    .join(sep);
}

function toPosix(p: string): string {
  return p.split(path.sep).join("/").replace(/\\/g, "/");
}

function encodeLinkPath(p: string): string {
  return p.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
}

export interface UpsertResult {
  text: string;
  changed: boolean;
  /** "updated", "inserted", "unchanged" or "absent" (no bar and insert was false). */
  action: "updated" | "inserted" | "unchanged" | "absent";
}

/**
 * Replace the language bar in LF-normalized `text`, or insert it at the top
 * (after front matter) when `insert` is true.
 */
export function upsertSwitcher(text: string, bar: string, insert: boolean): UpsertResult {
  const lines = text.split("\n");
  const at = findSwitcher(lines);
  if (at >= 0) {
    if (lines[at] === bar) return { text, changed: false, action: "unchanged" };
    lines[at] = bar;
    return { text: lines.join("\n"), changed: true, action: "updated" };
  }
  if (!insert) return { text, changed: false, action: "absent" };

  const regions = scan(lines, { frontMatter: true });
  const fm = regions.find((r) => r.kind === "frontmatter");
  const head = fm ? lines.slice(0, fm.end + 1) : [];
  let rest = fm ? lines.slice(fm.end + 1) : lines;
  while (rest.length > 1 && rest[0]!.trim() === "") rest = rest.slice(1);
  const restText = rest.join("\n");
  const body = restText.trim() === "" ? `${bar}\n` : `${bar}\n\n${restText}`;
  const out = head.length ? `${head.join("\n")}\n\n${body}` : body;
  return { text: out, changed: true, action: "inserted" };
}

/** Removes the language bar (and the blank line after it) from LF text, for hashing. */
export function stripSwitcher(text: string): string {
  const lines = text.split("\n");
  const at = findSwitcher(lines);
  if (at < 0) return text;
  const drop = at + 1 < lines.length && lines[at + 1]!.trim() === "" ? 2 : 1;
  lines.splice(at, drop);
  return lines.join("\n");
}
