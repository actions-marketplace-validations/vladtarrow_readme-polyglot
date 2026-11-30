import { createHash } from "node:crypto";
import { stripSwitcher } from "../switcher.ts";
import { HEADING, headingLevel, regionMask, scan } from "./scan.ts";

/**
 * A document is split at every ATX heading (# to ######) that is not inside code,
 * comments or raw HTML. Section 0 is the preamble before the first heading (it may be empty).
 * Concatenating body + trailing of every section gives back the exact text.
 */
export interface Section {
  index: number;
  /** 0 for the preamble, 1-6 for headings. */
  level: number;
  /** Heading text without the # marks; "" for the preamble. */
  heading: string;
  /** Section text without trailing whitespace. */
  body: string;
  /** Whitespace after the body, up to the next section. */
  trailing: string;
  /** Hash of the body with the language bar removed. */
  hash: string;
}

export interface Doc {
  sections: Section[];
  eol: "\n" | "\r\n";
  bom: boolean;
}

export interface Normalized {
  text: string;
  eol: "\n" | "\r\n";
  bom: boolean;
}

export function normalizeText(raw: string): Normalized {
  const bom = raw.charCodeAt(0) === 0xfeff;
  const noBom = bom ? raw.slice(1) : raw;
  const crlf = (noBom.match(/\r\n/g) ?? []).length;
  const lf = (noBom.match(/\n/g) ?? []).length;
  const eol = crlf > 0 && crlf * 2 >= lf ? "\r\n" : "\n";
  return { text: noBom.replace(/\r\n?/g, "\n"), eol, bom };
}

export function denormalizeText(text: string, eol: "\n" | "\r\n", bom = false): string {
  const body = eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
  return bom ? `﻿${body}` : body;
}

export function hashText(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

/** Hash of a section body that ignores the language bar and surrounding blank lines. */
export function hashBody(body: string): string {
  const stripped = stripSwitcher(body).replace(/^\n+/, "").replace(/\s+$/, "");
  return hashText(stripped);
}

function headingText(line: string): string {
  return line
    .replace(HEADING, "")
    .replace(/[ \t]+#+[ \t]*$/, "")
    .trim();
}

/** Splits LF-normalized text into sections. */
export function splitSections(text: string): Section[] {
  const lines = text.split("\n");
  const mask = regionMask(lines.length, scan(lines, { frontMatter: true }));
  const starts: number[] = [0];
  for (let i = 0; i < lines.length; i++) {
    if (!mask[i] && headingLevel(lines[i]!) > 0) {
      if (i === 0) continue;
      starts.push(i);
    }
  }
  // Character offset of each line start.
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) {
    offsets.push(pos);
    pos += line.length + 1;
  }

  const sections: Section[] = [];
  const firstIsHeading = lines.length > 0 && !mask[0] && headingLevel(lines[0]!) > 0;
  if (firstIsHeading) {
    // Empty preamble so section 0 is always the preamble.
    sections.push(makeSection(0, "", 0, ""));
  }
  for (let s = 0; s < starts.length; s++) {
    const a = starts[s]!;
    const b = s + 1 < starts.length ? starts[s + 1]! : lines.length;
    const from = offsets[a]!;
    const to = b < lines.length ? offsets[b]! : text.length;
    const chunk = text.slice(from, to);
    const level = !mask[a] ? headingLevel(lines[a]!) : 0;
    const isPreamble = !(a > 0 || firstIsHeading);
    sections.push(
      makeSection(sections.length, chunk, isPreamble ? 0 : level, isPreamble ? "" : headingText(lines[a]!)),
    );
  }
  return sections;
}

function makeSection(index: number, chunk: string, level: number, heading: string): Section {
  const body = chunk.replace(/\s+$/, "");
  return {
    index,
    level,
    heading,
    body,
    trailing: chunk.slice(body.length),
    hash: hashBody(body),
  };
}

export function parseDoc(raw: string): Doc {
  const n = normalizeText(raw);
  return { sections: splitSections(n.text), eol: n.eol, bom: n.bom };
}

export function joinSections(parts: { body: string; trailing: string }[]): string {
  return parts.map((p) => p.body + p.trailing).join("");
}

/** Short human label for messages: "## Install" or "(top of file)". */
export function sectionLabel(s: Pick<Section, "level" | "heading">): string {
  return s.level === 0 ? "(top of file)" : `${"#".repeat(s.level)} ${s.heading}`;
}
