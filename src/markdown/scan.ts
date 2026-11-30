/**
 * Line-level scanner for Markdown. It finds the multi-line constructs that must never be
 * split or translated: front matter, fenced code, multi-line HTML comments, raw HTML
 * elements (<pre>, <script>, <style>, <textarea>), display math and indented code.
 *
 * Input is LF-normalized text split on "\n". Line indices are 0-based and `end` is inclusive.
 */

export type RegionKind = "frontmatter" | "fence" | "comment" | "rawhtml" | "math" | "indented";

export interface Region {
  kind: RegionKind;
  start: number;
  end: number;
}

const FENCE_OPEN = /^(\s*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;
const RAW_OPEN = /^ {0,3}<(pre|script|style|textarea)(?=[\s>]|$)/i;
const LIST_ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])( +|\t|$)/;
const INDENTED = /^(?: {4}|\t)/;

export interface ScanOptions {
  /** Detect YAML (---) or TOML (+++) front matter on the first line. */
  frontMatter?: boolean;
}

function indentWidth(line: string): number {
  let w = 0;
  for (const ch of line) {
    if (ch === " ") w += 1;
    else if (ch === "\t") w += 4 - (w % 4);
    else break;
  }
  return w;
}

/** Removes inline code spans from a single line, so `<!--` inside backticks is ignored. */
function stripInlineCode(line: string): string {
  return line.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, "");
}

export function scan(lines: string[], opts: ScanOptions = {}): Region[] {
  const regions: Region[] = [];
  const n = lines.length;
  let i = 0;

  if (opts.frontMatter && n > 1) {
    const first = (lines[0] ?? "").trimEnd();
    if (first === "---" || first === "+++") {
      const closers = first === "---" ? ["---", "..."] : ["+++"];
      for (let j = 1; j < n; j++) {
        if (closers.includes((lines[j] ?? "").trimEnd())) {
          regions.push({ kind: "frontmatter", start: 0, end: j });
          i = j + 1;
          break;
        }
      }
    }
  }

  let prevBlank = true;
  // Content indent of the innermost open list item, or -1 when not in a list.
  let listIndent = -1;

  for (; i < n; i++) {
    const line = lines[i] ?? "";
    const blank = line.trim() === "";

    if (blank) {
      prevBlank = true;
      continue;
    }

    const width = indentWidth(line);

    // A non-indented, non-list line after a blank line ends the list.
    if (listIndent >= 0 && prevBlank && width < listIndent && !LIST_ITEM.test(line)) {
      listIndent = -1;
    }

    // Indented code: after a blank line, indented 4+ columns past the current list content.
    const codeIndent = listIndent >= 0 ? listIndent + 4 : 4;
    if (prevBlank && width >= codeIndent && (listIndent >= 0 || INDENTED.test(line))) {
      let j = i;
      let last = i;
      while (j + 1 < n) {
        const next = lines[j + 1] ?? "";
        if (next.trim() === "") {
          j++;
          continue;
        }
        if (indentWidth(next) >= codeIndent) {
          j++;
          last = j;
          continue;
        }
        break;
      }
      regions.push({ kind: "indented", start: i, end: last });
      i = last;
      prevBlank = false;
      continue;
    }

    const fence = FENCE_OPEN.exec(line);
    if (fence && !(fence[2]!.startsWith("`") && fence[3]!.includes("`"))) {
      const opener = LIST_ITEM.exec(line);
      if (opener) listIndent = opener[1]!.length + opener[2]!.length + 1;
      const ch = fence[2]![0]!;
      const len = fence[2]!.length;
      let j = i + 1;
      for (; j < n; j++) {
        const close = FENCE_CLOSE.exec(lines[j] ?? "");
        if (close && close[1]![0] === ch && close[1]!.length >= len) break;
      }
      const end = Math.min(j, n - 1);
      regions.push({ kind: "fence", start: i, end });
      i = end;
      prevBlank = false;
      continue;
    }

    const raw = RAW_OPEN.exec(line);
    if (raw) {
      const closeTag = new RegExp(`</${raw[1]}\\s*>`, "i");
      let j = i;
      while (j < n && !closeTag.test(lines[j] ?? "")) j++;
      const end = Math.min(j, n - 1);
      regions.push({ kind: "rawhtml", start: i, end });
      i = end;
      prevBlank = false;
      continue;
    }

    // Multi-line HTML comment (an opening <!-- with no --> after it on the same line).
    const visible = stripInlineCode(line);
    const open = visible.lastIndexOf("<!--");
    if (open >= 0 && visible.indexOf("-->", open + 4) < 0) {
      let j = i + 1;
      while (j < n && !(lines[j] ?? "").includes("-->")) j++;
      const end = Math.min(j, n - 1);
      regions.push({ kind: "comment", start: i, end });
      i = end;
      prevBlank = false;
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === "$$" || (trimmed.startsWith("$$") && !trimmed.endsWith("$$"))) {
      let j = i + 1;
      while (j < n && !(lines[j] ?? "").trim().endsWith("$$")) j++;
      const end = Math.min(j, n - 1);
      regions.push({ kind: "math", start: i, end });
      i = end;
      prevBlank = false;
      continue;
    }
    if (trimmed.length > 4 && trimmed.startsWith("$$") && trimmed.endsWith("$$")) {
      regions.push({ kind: "math", start: i, end: i });
      prevBlank = false;
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      const markerEnd = item[1]!.length + item[2]!.length;
      const rest = line.slice(markerEnd);
      const pad = rest.length - rest.trimStart().length;
      // CommonMark: 1-4 spaces after the marker set the content indent; 5+ means indented code.
      listIndent = markerEnd + (pad >= 1 && pad <= 4 ? pad : 1);
    } else if (/^ {0,3}#{1,6}(\s|$)/.test(line) && width < 4) {
      listIndent = -1;
    }

    prevBlank = false;
  }

  return regions;
}

/** Per-line flags: true when the line belongs to a protected multi-line region. */
export function regionMask(lineCount: number, regions: Region[]): boolean[] {
  const mask = new Array<boolean>(lineCount).fill(false);
  for (const r of regions) for (let k = r.start; k <= r.end; k++) mask[k] = true;
  return mask;
}

export const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+|$)/;

/** ATX heading level of a line, or 0. */
export function headingLevel(line: string): number {
  const m = HEADING.exec(line);
  return m ? m[1]!.length : 0;
}
