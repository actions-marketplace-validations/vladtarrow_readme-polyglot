import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.ts";
import { toKey, variantPath } from "./languages.ts";
import { denormalizeText, normalizeText } from "./markdown/sections.ts";
import { type SwitcherEntry, renderSwitcher, upsertSwitcher } from "./switcher.ts";

export interface SwitcherChange {
  file: string;
  action: "updated" | "inserted" | "unchanged" | "absent" | "missing";
}

/** Insert or update the language bar in each source file and every existing translation. */
export function applySwitcher(cfg: Config, cwd: string, opts: { dryRun?: boolean } = {}): SwitcherChange[] {
  const changes: SwitcherChange[] = [];
  for (const file of cfg.files) {
    const key = toKey(cwd, file);
    const entries: SwitcherEntry[] = [
      { lang: cfg.sourceLanguage, file: key },
      ...cfg.languages.map((l) => ({ lang: l, file: variantPath(key, l) })),
    ];
    for (const e of entries) {
      const p = path.resolve(cwd, e.file);
      if (!fs.existsSync(p)) {
        changes.push({ file: e.file, action: "missing" });
        continue;
      }
      const raw = fs.readFileSync(p, "utf8");
      const n = normalizeText(raw);
      const bar = renderSwitcher({ entries, current: e.lang, labels: cfg.labels });
      const up = upsertSwitcher(n.text, bar, true);
      if (up.changed && !opts.dryRun) fs.writeFileSync(p, denormalizeText(up.text, n.eol, n.bom), "utf8");
      changes.push({ file: e.file, action: up.action });
    }
  }
  return changes;
}
