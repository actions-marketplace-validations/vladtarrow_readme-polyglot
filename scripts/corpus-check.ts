/**
 * Robustness check on real Markdown files, without any model:
 *  1. protect -> restore with no change must give back every section byte for byte;
 *  2. a fake "translation" (the mock server's: "[xx] " before every line with words) must pass
 *     the structure checks and the byte-for-byte span verification.
 *
 * Usage: bun scripts/corpus-check.ts <folder-with-.md-files>
 */
import fs from "node:fs";
import path from "node:path";
import { checkStructure, collectReferenceLabels, hasTranslatableText, protect, restore, verifySpans } from "../src/markdown/protect.ts";
import { normalizeText, splitSections } from "../src/markdown/sections.ts";
import { fakeTranslate } from "../test/mock-llm.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: bun scripts/corpus-check.ts <folder>");
  process.exit(2);
}
const files = fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)).sort();
let sections = 0;
let spans = 0;
let translatable = 0;
let lossless = 0;
let accepted = 0;
const rejected: string[] = [];
for (const f of files) {
  const text = normalizeText(fs.readFileSync(path.join(dir, f), "utf8")).text;
  const refs = collectReferenceLabels(text);
  for (const s of splitSections(text)) {
    sections++;
    const opts = { frontMatter: s.index === 0, referenceLabels: refs };
    const p = protect(s.body, opts);
    spans += p.spans.length;
    if (restore(p.text, p) === s.body) lossless++;
    else rejected.push(`${f} #${s.index} "${s.heading}": round trip changed the text`);
    if (!hasTranslatableText(p)) continue;
    translatable++;
    const out = fakeTranslate(p.text, "xx");
    const problems = checkStructure(p.text, out, p);
    const restored = problems.length ? "" : restore(out, p);
    const all = problems.length ? problems : verifySpans(s.body, restored, opts);
    if (all.length) rejected.push(`${f} #${s.index} "${s.heading}": ${all.join("; ")}`);
    else accepted++;
  }
}
console.log(`files: ${files.length}`);
console.log(`sections: ${sections} (with words: ${translatable})`);
console.log(`protected spans: ${spans}`);
console.log(`round trip lossless: ${lossless}/${sections}`);
console.log(`fake translation accepted: ${accepted}/${translatable}`);
for (const r of rejected.slice(0, 40)) console.log(`  - ${r}`);
