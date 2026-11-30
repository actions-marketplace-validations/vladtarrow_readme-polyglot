/**
 * In-page links such as [Install](#install) point at GitHub's heading slugs. A translated
 * heading gets a different slug, which would break every table of contents in the
 * translations. So for each heading that the source links to, the translated heading gets
 * an explicit anchor with the original slug:  ## 安装 <a id="install"></a>
 * GitHub keeps id attributes (prefixed "user-content-") and resolves #install to them.
 */
import type { Section } from "./sections.ts";
import { HEADING, regionMask, scan } from "./scan.ts";

const ANCHOR_TAIL = / <a id="([^"]*)"><\/a>$/;

/** Text GitHub would show for a heading line, roughly: markup removed. */
function headingVisibleText(line: string): string {
  return line
    .replace(HEADING, "")
    .replace(/[ \t]+#+[ \t]*$/, "")
    .replace(ANCHOR_TAIL, "")
    .replace(/<[^>]*>/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/`/g, "")
    .replace(/(^|[\s(])[*_]+|[*_]+(?=$|[\s).,:;!?])/g, "$1")
    .trim();
}

/** GitHub-style slug (github-slugger rules) without the duplicate suffix. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** Slug of each section's heading in document order, with -1, -2 suffixes for repeats; "" for the preamble. */
export function headingSlugs(sections: Pick<Section, "level" | "body">[]): string[] {
  const seen = new Map<string, number>();
  return sections.map((s) => {
    if (s.level === 0) return "";
    const base = slugify(headingVisibleText(s.body.split("\n")[0] ?? ""));
    let slug = base;
    const n = seen.get(base) ?? 0;
    if (n > 0) slug = `${base}-${n}`;
    seen.set(base, n + 1);
    if (slug !== base) seen.set(slug, (seen.get(slug) ?? 0) + 1);
    return slug;
  });
}

/** Fragments (without #) that the text links to: [x](#a), [x]: #a, href="#a". */
export function linkedFragments(text: string): Set<string> {
  const lines = text.split("\n");
  const mask = regionMask(lines.length, scan(lines, { frontMatter: true }));
  const visible = lines.filter((_, i) => !mask[i]).join("\n").replace(/(`+)[\s\S]*?\1/g, "");
  const out = new Set<string>();
  const add = (frag: string) => {
    try {
      out.add(decodeURIComponent(frag).toLowerCase());
    } catch {
      out.add(frag.toLowerCase());
    }
  };
  for (const m of visible.matchAll(/\]\(<?#([^)\s>"']+)/g)) add(m[1]!);
  for (const m of visible.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?#(\S+?)>?(?:\s|$)/gm)) add(m[1]!);
  for (const m of visible.matchAll(/href\s*=\s*["']#([^"']+)["']/gi)) add(m[1]!);
  return out;
}

function firstLine(body: string): string {
  const nl = body.indexOf("\n");
  return nl < 0 ? body : body.slice(0, nl);
}

/** Removes an anchor this tool added to a translated heading (not one the source heading has itself). */
export function withoutOwnAnchor(body: string, sourceBody: string): string {
  const first = firstLine(body);
  if (!HEADING.test(first) || !ANCHOR_TAIL.test(first) || ANCHOR_TAIL.test(firstLine(sourceBody))) return body;
  return first.replace(ANCHOR_TAIL, "") + body.slice(first.length);
}

/**
 * Adds (or updates) `<a id="slug"></a>` at the end of each translated heading whose source
 * slug is linked and differs from the translated slug. Bodies are aligned with `source`.
 */
export function addAnchors(bodies: string[], source: Pick<Section, "level" | "body">[], linked: Set<string>): string[] {
  const cleaned = bodies.map((b, i) => withoutOwnAnchor(b, source[i]?.body ?? ""));
  if (!linked.size) return cleaned;
  const srcSlugs = headingSlugs(source);
  const tgtSlugs = headingSlugs(cleaned.map((b, i) => ({ level: source[i]?.level ?? 0, body: b })));
  return cleaned.map((body, i) => {
    const want = srcSlugs[i];
    if (!want || !linked.has(want) || tgtSlugs[i] === want) return body;
    const first = firstLine(body);
    if (!HEADING.test(first) || ANCHOR_TAIL.test(first)) return body;
    return `${first} <a id="${want}"></a>${body.slice(first.length)}`;
  });
}
