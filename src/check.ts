import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.ts";
import { toKey, variantPath } from "./languages.ts";
import { readLock } from "./lock.ts";
import { withoutOwnAnchor } from "./markdown/anchors.ts";
import { collectReferenceLabels, diffSpans, preview, protectedSpans } from "./markdown/protect.ts";
import { normalizeText, sectionLabel, splitSections } from "./markdown/sections.ts";
import { type SwitcherEntry, findSwitcher, renderSwitcher } from "./switcher.ts";

export type IssueCode = "missing-source" | "missing" | "untracked" | "stale" | "failed" | "glossary" | "switcher" | "integrity" | "edited";

export interface CheckIssue {
  file: string;
  lang?: string;
  /** error = check fails; warning = fails only with strict; info = never fails. */
  level: "error" | "warning" | "info";
  code: IssueCode;
  message: string;
}

export interface CheckResult {
  ok: boolean;
  issues: CheckIssue[];
  /** Every (file, language) pair checked, with "ok" or the first error code. */
  checked: { file: string; lang: string; status: string }[];
}

export interface CheckOptions {
  config: Config;
  cwd: string;
  /** Warnings fail the check too. */
  strict?: boolean;
}

export function check(opts: CheckOptions): CheckResult {
  const cfg = opts.config;
  const cwd = opts.cwd;
  const lock = readLock(path.resolve(cwd, cfg.lockfile));
  const glossary = [...new Set(cfg.glossary.map((t) => t.trim()).filter(Boolean))].sort();
  const issues: CheckIssue[] = [];
  const checked: CheckResult["checked"] = [];

  for (const file of cfg.files) {
    const key = toKey(cwd, file);
    const srcPath = path.resolve(cwd, file);
    if (!fs.existsSync(srcPath)) {
      issues.push({ file: key, level: "error", code: "missing-source", message: `${key} not found` });
      continue;
    }
    const srcText = normalizeText(fs.readFileSync(srcPath, "utf8")).text;
    const sections = splitSections(srcText);
    const refs = collectReferenceLabels(srcText);
    const entries: SwitcherEntry[] = [
      { lang: cfg.sourceLanguage, file: key },
      ...cfg.languages.map((l) => ({ lang: l, file: variantPath(key, l) })),
    ];
    const barFor = (lang: string) => renderSwitcher({ entries, current: lang, labels: cfg.labels });

    const srcLines = srcText.split("\n");
    const srcBar = findSwitcher(srcLines);
    if (srcBar >= 0 && srcLines[srcBar] !== barFor(cfg.sourceLanguage)) {
      issues.push({ file: key, level: "error", code: "switcher", message: `${key}: language bar is out of date` });
    } else if (srcBar < 0 && cfg.switcher) {
      issues.push({ file: key, level: "error", code: "switcher", message: `${key}: no language bar` });
    }

    for (const lang of cfg.languages) {
      const targetKey = variantPath(key, lang);
      const targetPath = path.resolve(cwd, targetKey);
      const before = issues.length;
      const add = (level: CheckIssue["level"], code: IssueCode, message: string) => issues.push({ file: key, lang, level, code, message });
      const entry = lock.files[key]?.[lang];

      if (!fs.existsSync(targetPath)) {
        add("error", "missing", `${targetKey} does not exist`);
      } else if (!entry) {
        add("error", "untracked", `${targetKey} is not in ${cfg.lockfile}`);
      } else {
        const tText = normalizeText(fs.readFileSync(targetPath, "utf8")).text;
        const tSections = splitSections(tText);
        const current = sections.map((s) => s.hash);
        const known = new Set(entry.source.filter((h): h is string => !!h));
        const failed = entry.source.filter((h) => h === null).length;
        const aligned0 = entry.source.length === sections.length;
        // Sections with no translation on record (a failed one is reported as "failed" instead).
        const unmatched = sections.filter((s, i) => !known.has(s.hash) && !(aligned0 && entry.source[i] === null));
        const gone = entry.source.filter((h) => h && !current.includes(h)).length;
        const edited = Math.min(unmatched.length, gone);
        const added = unmatched.length - edited;
        const removed = gone - edited;
        if (failed) add("error", "failed", `${failed} section(s) failed to translate last time`);
        if (unmatched.length || removed) {
          const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
          const counts: string[] = [];
          if (edited) counts.push(`${plural(edited, "section")} changed`);
          if (added) counts.push(edited ? `${added} new` : plural(added, "new section"));
          if (removed) counts.push(edited || added ? `${removed} removed` : `${plural(removed, "section")} removed`);
          const names = unmatched.slice(0, 5).map((s) => `"${sectionLabel(s)}"`);
          const more = unmatched.length > 5 ? ` and ${unmatched.length - 5} more` : "";
          add("error", "stale", `${counts.join(", ")}${names.length ? `: ${names.join(", ")}${more}` : ""}`);
        } else if (!failed && entry.source.join("\n") !== current.join("\n")) {
          add("error", "stale", "sections were reordered");
        }

        const prev = new Set(entry.glossary ?? []);
        const changedTerms = [...glossary.filter((t) => !prev.has(t)), ...[...prev].filter((t) => !glossary.includes(t))];
        const touched = changedTerms.length ? sections.filter((s) => changedTerms.some((t) => s.body.includes(t))) : [];
        if (touched.length) {
          add("error", "glossary", `glossary changed (${changedTerms.join(", ")}); ${touched.length} section(s) use the changed terms`);
        }

        const tLines = tText.split("\n");
        const tBar = findSwitcher(tLines);
        if (srcBar >= 0 || cfg.switcher) {
          if (tBar < 0) add("error", "switcher", `${targetKey}: no language bar`);
          else if (tLines[tBar] !== barFor(lang)) add("error", "switcher", `${targetKey}: language bar is out of date`);
        }

        const aligned = tSections.length === sections.length;
        if (aligned) {
          const edited = tSections.filter((t, i) => entry.target[i] !== undefined && entry.target[i] !== t.hash).length;
          if (edited) add("info", "edited", `${edited} section(s) edited by hand since the last sync (kept on the next run)`);
          // Byte-for-byte check of code, links and markup in sections that are up to date.
          const problems: string[] = [];
          sections.forEach((s, i) => {
            if (entry.source[i] !== s.hash) return;
            const popts = { frontMatter: i === 0, glossary, referenceLabels: refs };
            const d = diffSpans(protectedSpans(s.body, popts), protectedSpans(withoutOwnAnchor(tSections[i]!.body, s.body), popts));
            if (d.missing.length || d.extra.length) {
              const sample = [...d.missing.map((x) => `missing ${JSON.stringify(preview(x, 40))}`), ...d.extra.map((x) => `extra ${JSON.stringify(preview(x, 40))}`)];
              problems.push(`"${sectionLabel(s)}": ${sample.slice(0, 2).join(", ")}`);
            }
          });
          if (problems.length) {
            add("warning", "integrity", `code, links or markup differ from ${key} in ${problems.length} section(s): ${problems.slice(0, 3).join("; ")}`);
          }
        } else {
          add(
            "error",
            "edited",
            `${targetKey} has ${tSections.length} sections, ${key} has ${sections.length}: its headings no longer match, so hand-edited sections would be re-translated. Make the headings match again.`,
          );
        }
      }

      const mine = issues.slice(before);
      const firstError = mine.find((x) => x.level === "error") ?? (opts.strict ? mine.find((x) => x.level === "warning") : undefined);
      checked.push({ file: key, lang, status: firstError ? firstError.code : "ok" });
    }
  }

  const ok = !issues.some((i) => i.level === "error" || (opts.strict && i.level === "warning"));
  return { ok, issues, checked };
}
