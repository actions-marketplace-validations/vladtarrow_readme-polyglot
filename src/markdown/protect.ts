import { isSwitcherLine } from "../switcher.ts";
import { headingLevel, scan } from "./scan.ts";

/**
 * Placeholder protection. Everything a translation must not touch is replaced by a token
 * such as ⟦3⟧ before the text goes to the model, and put back afterwards:
 * front matter, fenced and indented code, inline code, HTML tags and comments, URLs,
 * link destinations, images and badges, reference labels, footnotes, GitHub alerts,
 * math, entities, escapes, emoji shortcodes and glossary terms.
 */

export type SpanKind =
  | "frontmatter"
  | "fence"
  | "comment"
  | "rawhtml"
  | "math"
  | "indented"
  | "switcher"
  | "refdef"
  | "tablerule"
  | "hr"
  | "escape"
  | "code"
  | "autolink"
  | "html"
  | "badge"
  | "image"
  | "linkdest"
  | "reflabel"
  | "footnote"
  | "alert"
  | "task"
  | "url"
  | "entity"
  | "emoji"
  | "glossary";

export interface Protected {
  /** Text with placeholders, sent to the model. */
  text: string;
  /** Indent in front of a block placeholder, by id (part of what verification compares). */
  prefixes: Map<number, string>;
  /** Original text of each placeholder, by id. */
  spans: string[];
  kinds: SpanKind[];
  open: string;
  close: string;
}

export interface ProtectOptions {
  /** Treat a leading --- or +++ block as front matter (only for the top of a file). */
  frontMatter?: boolean;
  /** Terms that must stay untranslated (case-sensitive, whole words). */
  glossary?: readonly string[];
  /** Normalized labels of reference definitions in the whole document. */
  referenceLabels?: ReadonlySet<string>;
}

const DELIMITERS: [string, string][] = [
  ["⟦", "⟧"],
  ["⟪", "⟫"],
  ["⦃", "⦄"],
  ["⟬", "⟭"],
];

const REFDEF = /^ {0,3}\[(?!\^)((?:\\.|[^\\\]])+)\]:[ \t]*\S/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/y;
const AUTOLINK =
  /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
const URL_START = /(?:https?:\/\/[^\s<]|www\.[A-Za-z0-9])/y;
const URL_BODY = /[^\s<]*/y;
const EMAIL = /(?:mailto:)?[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/y;
const ENTITY = /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/y;
const EMOJI = /:[a-z0-9_+-]*[a-z][a-z0-9_+-]*:(?![A-Za-z0-9:])/y;
const MATH_INLINE = /\$(?=[^\s$])(?:\\.|[^$\\\n])*?[^\s$\\]\$(?![\d$])|\$[^\s$\\]\$(?![\d$])/y;
const ALERT = /\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/iy;
const FOOTNOTE = /\[\^[^\]\s]+\]/y;
const TASK = /\[[ xX]\]/y;
const TASK_PREFIX = /^[ \t]*(?:>[ \t]*)*(?:[-+*]|\d{1,9}[.)])[ \t]+$/;
const WORD = /[\p{L}\p{N}_]/u;
const LETTER = /\p{L}/u;

export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Labels of all reference definitions ([label]: url) outside code. */
export function collectReferenceLabels(text: string): Set<string> {
  const lines = text.split("\n");
  const regions = scan(lines, { frontMatter: true });
  const inRegion = new Array<boolean>(lines.length).fill(false);
  for (const r of regions) for (let k = r.start; k <= r.end; k++) inRegion[k] = true;
  const labels = new Set<string>();
  lines.forEach((line, i) => {
    if (inRegion[i]) return;
    const m = REFDEF.exec(line);
    if (m) labels.add(normalizeLabel(m[1]!));
  });
  return labels;
}

function pickDelimiters(text: string): [string, string] {
  for (const pair of DELIMITERS) {
    if (!text.includes(pair[0]) && !text.includes(pair[1])) return pair;
  }
  throw new Error("The text contains every placeholder bracket readme-polyglot knows; cannot protect it safely.");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function tokenPattern(open: string, close: string, flags = "g"): RegExp {
  return new RegExp(`${escapeRe(open)}\\s*(\\d+)\\s*${escapeRe(close)}`, flags);
}

class Builder {
  spans: string[] = [];
  kinds: SpanKind[] = [];
  constructor(
    readonly open: string,
    readonly close: string,
  ) {}
  add(text: string, kind: SpanKind): string {
    this.spans.push(text);
    this.kinds.push(kind);
    return `${this.open}${this.spans.length - 1}${this.close}`;
  }
}

function leadingWs(line: string): string {
  return /^[ \t]*/.exec(line)![0];
}

export function protect(text: string, opts: ProtectOptions = {}): Protected {
  const [open, close] = pickDelimiters(text);
  const b = new Builder(open, close);
  const lines = text.split("\n");
  const regions = scan(lines, { frontMatter: opts.frontMatter ?? false });
  const regionAt = new Map(regions.map((r) => [r.start, r]));
  const out: string[] = [];
  const prefixes = new Map<number, string>();

  for (let i = 0; i < lines.length; i++) {
    const region = regionAt.get(i);
    if (region) {
      const block = lines.slice(region.start, region.end + 1).join("\n");
      if (region.kind === "indented") {
        out.push(b.add(block, "indented"));
      } else {
        const indent = leadingWs(lines[i]!);
        if (indent) prefixes.set(b.spans.length, indent);
        out.push(indent + b.add(block.slice(indent.length), region.kind));
      }
      i = region.end;
      continue;
    }
    const line = lines[i]!;
    const indent = leadingWs(line);
    if (isSwitcherLine(line)) out.push(indent + b.add(line.slice(indent.length), "switcher"));
    else if (REFDEF.test(line)) out.push(indent + b.add(line.slice(indent.length), "refdef"));
    else if (line.includes("|") && line.includes("-") && TABLE_RULE.test(line))
      out.push(indent + b.add(line.slice(indent.length), "tablerule"));
    else if (HR.test(line)) out.push(indent + b.add(line.slice(indent.length), "hr"));
    else out.push(line);
  }

  const inline = protectInline(out.join("\n"), b, opts);
  return { text: inline, spans: b.spans, kinds: b.kinds, open, close, prefixes };
}

/** Index of the ] that closes the [ at `start`, skipping escapes and code spans; -1 if none. */
function matchBracket(src: string, start: number, limit = 2000): number {
  let depth = 0;
  const end = Math.min(src.length, start + limit);
  for (let j = start; j < end; j++) {
    const c = src[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "`") {
      const run = backtickRun(src, j);
      const closeAt = findClosingRun(src, j + run, run);
      if (closeAt >= 0) {
        j = closeAt + run - 1;
        continue;
      }
      j += run - 1;
      continue;
    }
    if (c === "\n" && src[j + 1] === "\n") return -1;
    if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/** Given src[start] === "(", the index just past the matching ")" of a link destination; -1 if none. */
function matchDestination(src: string, start: number, limit = 2000): number {
  let depth = 0;
  let quote: string | null = null;
  const end = Math.min(src.length, start + limit);
  for (let j = start; j < end; j++) {
    const c = src[j]!;
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "\n" && src[j + 1] === "\n") return -1;
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if ((c === '"' || c === "'") && /\s/.test(src[j - 1] ?? "")) {
      quote = c;
      continue;
    }
    if (c === "<" && j === start + 1) {
      const gt = src.indexOf(">", j);
      if (gt < 0) return -1;
      j = gt;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

function backtickRun(src: string, i: number): number {
  let n = 0;
  while (src[i + n] === "`") n++;
  return n;
}

/** Start index of the next run of exactly `len` backticks at or after `from`, within the paragraph. */
function findClosingRun(src: string, from: number, len: number): number {
  for (let j = from; j < src.length; j++) {
    const c = src[j];
    if (c === "\n" && src[j + 1] === "\n") return -1;
    if (c === "`") {
      const run = backtickRun(src, j);
      if (run === len) return j;
      j += run - 1;
    }
  }
  return -1;
}

/** End index (exclusive) of an image starting at src[i] === "!" followed by "[", or -1. */
function matchImage(src: string, i: number, refs: ReadonlySet<string>): number {
  if (src[i] !== "!" || src[i + 1] !== "[") return -1;
  const close = matchBracket(src, i + 1);
  if (close < 0) return -1;
  return matchLinkTail(src, i + 1, close, refs, true);
}

/**
 * For a bracket pair [..] at open..close, the end of the whole link construct:
 * (destination), [label], [] or a defined shortcut. -1 if it is not a link.
 */
function matchLinkTail(src: string, open: number, close: number, refs: ReadonlySet<string>, allowShortcut: boolean): number {
  const next = src[close + 1];
  if (next === "(") return matchDestination(src, close + 1);
  if (next === "[") {
    const lc = matchBracket(src, close + 1, 1000);
    if (lc >= 0) {
      const label = src.slice(close + 2, lc);
      if (label.trim() === "") return refs.has(normalizeLabel(src.slice(open + 1, close))) ? lc + 1 : -1;
      return refs.has(normalizeLabel(label)) ? lc + 1 : -1;
    }
  }
  if (allowShortcut && refs.has(normalizeLabel(src.slice(open + 1, close)))) return close + 1;
  return -1;
}

const TRAILING_PUNCT = /[?!.,:*_~'"]$/;

function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    if (TRAILING_PUNCT.test(u)) {
      u = u.slice(0, -1);
      continue;
    }
    if (u.endsWith(")")) {
      const opens = (u.match(/\(/g) ?? []).length;
      const closes = (u.match(/\)/g) ?? []).length;
      if (closes > opens) {
        u = u.slice(0, -1);
        continue;
      }
    }
    if (u.endsWith("]")) {
      const opens = (u.match(/\[/g) ?? []).length;
      const closes = (u.match(/\]/g) ?? []).length;
      if (closes > opens) {
        u = u.slice(0, -1);
        continue;
      }
    }
    const ent = /&[A-Za-z0-9]+;$/.exec(u);
    if (ent) {
      u = u.slice(0, -ent[0].length);
      continue;
    }
    return u;
  }
}

function stickyMatch(re: RegExp, src: string, i: number): string | null {
  re.lastIndex = i;
  const m = re.exec(src);
  return m ? m[0] : null;
}

interface Pending {
  end: number;
  kind: SpanKind;
}

function protectInline(src: string, b: Builder, opts: ProtectOptions): string {
  const refs = opts.referenceLabels ?? new Set<string>();
  const terms = [...new Set((opts.glossary ?? []).map((t) => t.trim()).filter(Boolean))].sort((x, y) => y.length - x.length);
  const termsByFirst = new Map<string, string[]>();
  for (const t of terms) {
    const list = termsByFirst.get(t[0]!) ?? [];
    list.push(t);
    termsByFirst.set(t[0]!, list);
  }
  const tokenRe = new RegExp(`${escapeRe(b.open)}\\d+${escapeRe(b.close)}`, "y");
  const pending = new Map<number, Pending>();
  let out = "";
  let i = 0;

  const nextPendingAfter = (pos: number): number => {
    let best = src.length;
    for (const k of pending.keys()) if (k >= pos && k < best) best = k;
    return best;
  };

  while (i < src.length) {
    const p = pending.get(i);
    if (p) {
      pending.delete(i);
      out += "]" + b.add(src.slice(i + 1, p.end), p.kind);
      i = p.end;
      continue;
    }
    const c = src[i]!;
    // Inside link text nothing may run past the closing bracket of the link.
    const limit = pending.size ? nextPendingAfter(i + 1) : src.length;
    const fits = (len: number) => i + len <= limit;

    if (c === b.open[0]) {
      const tok = stickyMatch(tokenRe, src, i);
      if (tok) {
        out += tok;
        i += tok.length;
        continue;
      }
    }

    if (c === "\\" && i + 1 < src.length && ESCAPABLE.test(src[i + 1]!) && fits(2)) {
      out += b.add(src.slice(i, i + 2), "escape");
      i += 2;
      continue;
    }

    if (c === "`") {
      const run = backtickRun(src, i);
      const closeAt = findClosingRun(src, i + run, run);
      if (closeAt >= 0 && fits(closeAt + run - i)) {
        out += b.add(src.slice(i, closeAt + run), "code");
        i = closeAt + run;
      } else {
        out += src.slice(i, i + run);
        i += run;
      }
      continue;
    }

    if (c === "<") {
      if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i + 4);
        if (end >= 0 && fits(end + 3 - i)) {
          out += b.add(src.slice(i, end + 3), "comment");
          i = end + 3;
          continue;
        }
      }
      const auto = stickyMatch(AUTOLINK, src, i);
      if (auto && fits(auto.length)) {
        out += b.add(auto, "autolink");
        i += auto.length;
        continue;
      }
      const tag = stickyMatch(TAG, src, i);
      if (tag && fits(tag.length)) {
        const name = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(tag)?.[1]?.toLowerCase();
        if (name && ["code", "pre", "samp", "script", "style"].includes(name) && !tag.endsWith("/>")) {
          const closeRe = new RegExp(`</${name}\\s*>`, "ig");
          closeRe.lastIndex = i + tag.length;
          const m = closeRe.exec(src);
          if (m && fits(m.index + m[0].length - i)) {
            const end = m.index + m[0].length;
            out += b.add(src.slice(i, end), "html");
            i = end;
            continue;
          }
        }
        out += b.add(tag, "html");
        i += tag.length;
        continue;
      }
    }

    if (c === "[" && src[i + 1] === "!" && src[i + 2] === "[") {
      // Linked image, usually a badge: [![alt](src)](href)
      const imgEnd = matchImage(src, i + 1, refs);
      if (imgEnd > 0 && src[imgEnd] === "]") {
        const end = matchLinkTail(src, i, imgEnd, refs, false);
        if (end > 0 && fits(end - i)) {
          out += b.add(src.slice(i, end), "badge");
          i = end;
          continue;
        }
      }
    }

    if (c === "!" && src[i + 1] === "[") {
      const end = matchImage(src, i, refs);
      if (end > 0 && fits(end - i)) {
        out += b.add(src.slice(i, end), "image");
        i = end;
        continue;
      }
    }

    if (c === "[") {
      const alert = stickyMatch(ALERT, src, i);
      if (alert && fits(alert.length)) {
        out += b.add(alert, "alert");
        i += alert.length;
        continue;
      }
      const foot = stickyMatch(FOOTNOTE, src, i);
      if (foot && fits(foot.length)) {
        out += b.add(foot, "footnote");
        i += foot.length;
        continue;
      }
      const task = stickyMatch(TASK, src, i);
      if (task && fits(task.length)) {
        const lineStart = src.lastIndexOf("\n", i - 1) + 1;
        if (TASK_PREFIX.test(src.slice(lineStart, i))) {
          out += b.add(task, "task");
          i += task.length;
          continue;
        }
      }
      const close = matchBracket(src, i);
      if (close > 0 && close < limit) {
        const next = src[close + 1];
        if (next === "(") {
          const end = matchDestination(src, close + 1);
          if (end > 0) {
            pending.set(close, { end, kind: "linkdest" });
            out += "[";
            i++;
            continue;
          }
        } else if (next === "[") {
          const lc = matchBracket(src, close + 1, 1000);
          if (lc > 0) {
            const label = src.slice(close + 2, lc);
            if (label.trim() === "") {
              if (refs.has(normalizeLabel(src.slice(i + 1, close)))) {
                out += b.add(src.slice(i, lc + 1), "reflabel");
                i = lc + 1;
                continue;
              }
            } else if (refs.has(normalizeLabel(label))) {
              pending.set(close, { end: lc + 1, kind: "reflabel" });
              out += "[";
              i++;
              continue;
            }
          }
        } else if (refs.has(normalizeLabel(src.slice(i + 1, close)))) {
          out += b.add(src.slice(i, close + 1), "reflabel");
          i = close + 1;
          continue;
        }
      }
    }

    if (c === "$" && src[i + 1] !== "$" && src[i - 1] !== "$") {
      const math = stickyMatch(MATH_INLINE, src, i);
      if (math && fits(math.length)) {
        out += b.add(math, "math");
        i += math.length;
        continue;
      }
    }

    if (c === "&") {
      const ent = stickyMatch(ENTITY, src, i);
      if (ent && fits(ent.length)) {
        out += b.add(ent, "entity");
        i += ent.length;
        continue;
      }
    }

    if (c === ":" && !/[A-Za-z0-9:]/.test(src[i - 1] ?? "")) {
      const emoji = stickyMatch(EMOJI, src, i);
      if (emoji && fits(emoji.length)) {
        out += b.add(emoji, "emoji");
        i += emoji.length;
        continue;
      }
    }

    if ((c === "h" || c === "w") && !/[A-Za-z0-9]/.test(src[i - 1] ?? "") && stickyMatch(URL_START, src, i)) {
      URL_BODY.lastIndex = i;
      const raw = URL_BODY.exec(src)![0].slice(0, limit - i);
      const url = trimUrl(raw);
      if (url.length > 7) {
        out += b.add(url, "url");
        i += url.length;
        continue;
      }
    }

    if (/[A-Za-z0-9]/.test(c) && !/[A-Za-z0-9._%+-]/.test(src[i - 1] ?? "")) {
      const mail = stickyMatch(EMAIL, src, i);
      if (mail && fits(mail.length)) {
        out += b.add(mail, "url");
        i += mail.length;
        continue;
      }
    }

    const candidates = termsByFirst.get(c);
    if (candidates && !WORD.test(src[i - 1] ?? "")) {
      const term = candidates.find((t) => src.startsWith(t, i) && !WORD.test(src[i + t.length] ?? "") && fits(t.length));
      if (term) {
        out += b.add(term, "glossary");
        i += term.length;
        continue;
      }
    }

    out += c;
    i++;
  }
  return out;
}

/** True when the protected text still has words for the model to translate. */
export function hasTranslatableText(p: Protected): boolean {
  return LETTER.test(p.text.replace(tokenPattern(p.open, p.close), ""));
}

// ---------------------------------------------------------------------------
// Checking and restoring model output

/** Cleans common model wrapping: <think> blocks, an outer ``` fence, odd token spacing. */
export function cleanOutput(output: string, p: Pick<Protected, "open" | "close">): string {
  let s = output.replace(/\r\n?/g, "\n");
  s = s.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "");
  const fenced = /^\s*(`{3,}|~{3,})[A-Za-z0-9_-]*[ \t]*\n([\s\S]*?)\n[ \t]*\1[ \t]*\s*$/.exec(s);
  if (fenced) s = fenced[2]!;
  s = s.replace(tokenPattern(p.open, p.close), `${p.open}$1${p.close}`);
  return s.replace(/^\n+/, "").replace(/\s+$/, "");
}

function tokenIds(text: string, p: Pick<Protected, "open" | "close">): number[] {
  return [...text.matchAll(tokenPattern(p.open, p.close))].map((m) => Number(m[1]));
}

function headingLevels(text: string): number[] {
  return text
    .split("\n")
    .map((l) => headingLevel(l))
    .filter((l) => l > 0);
}

function setextLines(text: string): number {
  return text.split("\n").filter((l) => /^ {0,3}(?:=+|-{2,})[ \t]*$/.test(l)).length;
}

function tablePipes(text: string): number[] {
  return text
    .split("\n")
    .filter((l) => l.trimStart().startsWith("|"))
    .map((l) => (l.replace(/\\\|/g, "").match(/\|/g) ?? []).length);
}

function fmtIds(p: Pick<Protected, "open" | "close">, ids: number[]): string {
  return ids.map((id) => `${p.open}${id}${p.close}`).join(", ");
}

/**
 * Structural checks of a model answer against the protected input it was given:
 * every placeholder exactly once, same heading levels, same table pipes.
 * Returns a list of problems (empty when the answer is acceptable).
 */
export function checkStructure(input: string, output: string, p: Pick<Protected, "open" | "close">): string[] {
  const problems: string[] = [];
  const expected = tokenIds(input, p);
  const got = tokenIds(output, p);
  const want = new Map<number, number>();
  for (const id of expected) want.set(id, (want.get(id) ?? 0) + 1);
  const have = new Map<number, number>();
  for (const id of got) have.set(id, (have.get(id) ?? 0) + 1);
  const missing = [...want.keys()].filter((id) => (have.get(id) ?? 0) < want.get(id)!);
  const extra = [...have.keys()].filter((id) => (have.get(id) ?? 0) > (want.get(id) ?? 0));
  if (missing.length) problems.push(`missing placeholder(s) ${fmtIds(p, missing)}`);
  if (extra.length) problems.push(`placeholder(s) used too often or invented: ${fmtIds(p, extra)}`);

  const hIn = headingLevels(input);
  const hOut = headingLevels(output);
  if (hIn.join(",") !== hOut.join(",")) {
    problems.push(`headings changed: expected levels [${hIn.join(", ")}], got [${hOut.join(", ")}]`);
  }
  const sIn = setextLines(input);
  const sOut = setextLines(output);
  if (sOut > sIn) problems.push("new heading or rule lines (=== or ---) were added");
  const tIn = tablePipes(input);
  const tOut = tablePipes(output);
  if (tIn.join(",") !== tOut.join(",")) problems.push("table rows changed (different number of rows or | separators)");
  if (output.trim() === "" && input.trim() !== "") problems.push("empty answer");
  return problems;
}

const URL_GLUE_AFTER = /[\p{L}\p{N}]|[^\x00-\x7F\s]/u;
const URL_GLUE_BEFORE = /[\p{L}\p{N}]/u;

/**
 * Puts the original spans back. `overrides` replaces a span by id (used for the language bar).
 * Bare URLs that the translation glued to letters (common in Chinese) get a space so they stay links.
 */
export function restore(output: string, p: Protected, overrides: ReadonlyMap<number, string> = new Map()): string {
  const re = tokenPattern(p.open, p.close);
  let result = "";
  let last = 0;
  for (const m of output.matchAll(re)) {
    const id = Number(m[1]);
    const start = m.index!;
    let before = output.slice(last, start);
    const span = overrides.get(id) ?? p.spans[id] ?? m[0];
    if (p.kinds[id] === "url" && URL_GLUE_BEFORE.test(before.slice(-1))) before += " ";
    result += before + span;
    last = start + m[0].length;
    if (p.kinds[id] === "url") {
      const nextChar = output[last] ?? "";
      const nextIsToken = output.startsWith(p.open, last);
      if (nextChar && !nextIsToken && URL_GLUE_AFTER.test(nextChar)) result += " ";
    }
  }
  return result + output.slice(last);
}

// Glossary terms are restored by construction; extra mentions of a term are harmless.
const UNVERIFIED: ReadonlySet<SpanKind> = new Set<SpanKind>(["glossary"]);

/** Protected spans of a text as a sorted list, for byte-identical comparison. */
export function protectedSpans(text: string, opts: ProtectOptions = {}): string[] {
  const p = protect(text, opts);
  return p.spans
    .map((s, id) => (p.kinds[id] === "switcher" ? "<language bar>" : (p.prefixes.get(id) ?? "") + s))
    .filter((_, id) => !UNVERIFIED.has(p.kinds[id]!))
    .sort();
}

export interface SpanDiff {
  missing: string[];
  extra: string[];
}

export function diffSpans(expected: string[], actual: string[]): SpanDiff {
  const count = new Map<string, number>();
  for (const s of expected) count.set(s, (count.get(s) ?? 0) + 1);
  const extra: string[] = [];
  for (const s of actual) {
    const n = count.get(s) ?? 0;
    if (n > 0) count.set(s, n - 1);
    else extra.push(s);
  }
  const missing: string[] = [];
  for (const [s, n] of count) for (let k = 0; k < n; k++) missing.push(s);
  return { missing, extra };
}

export function preview(s: string, max = 60): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** Problems when the restored text does not contain exactly the source's protected spans. */
export function verifySpans(source: string, restored: string, opts: ProtectOptions = {}): string[] {
  const d = diffSpans(protectedSpans(source, opts), protectedSpans(restored, opts));
  const problems: string[] = [];
  if (d.missing.length) problems.push(`protected content lost or changed: ${d.missing.slice(0, 3).map((s) => JSON.stringify(preview(s))).join(", ")}`);
  if (d.extra.length) problems.push(`new code, link or markup added: ${d.extra.slice(0, 3).map((s) => JSON.stringify(preview(s))).join(", ")}`);
  return problems;
}
