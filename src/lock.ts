import fs from "node:fs";

/**
 * The lockfile records, per source file and language, the hash of every source section
 * the translation was made from and the hash of every translated section as written.
 * It holds hashes only (no text), so it stays small and diff-friendly. Commit it.
 */
export interface LockEntry {
  /** Source section hashes in order; null marks a section whose translation failed. */
  source: (string | null)[];
  /** Hashes of the translated sections as written. */
  target: string[];
  /** Glossary terms in effect when the entry was written (sorted). */
  glossary?: string[];
}

export interface Lockfile {
  lockfileVersion: 1;
  files: Record<string, Record<string, LockEntry>>;
}

export const DEFAULT_LOCKFILE = "readme-polyglot.lock.json";

export function emptyLock(): Lockfile {
  return { lockfileVersion: 1, files: {} };
}

export function parseLock(text: string, where = "lockfile"): Lockfile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`${where} is not valid JSON (${(e as Error).message}). Fix it or delete it to start over.`);
  }
  const obj = data as Partial<Lockfile>;
  if (!obj || typeof obj !== "object" || obj.lockfileVersion !== 1 || typeof obj.files !== "object" || obj.files === null) {
    throw new Error(`${where} has an unknown format (expected "lockfileVersion": 1).`);
  }
  for (const [file, langs] of Object.entries(obj.files)) {
    for (const [lang, entry] of Object.entries(langs ?? {})) {
      if (!Array.isArray(entry?.source) || !Array.isArray(entry?.target)) {
        throw new Error(`${where}: entry ${file} / ${lang} is malformed.`);
      }
    }
  }
  return obj as Lockfile;
}

export function readLock(file: string): Lockfile {
  if (!fs.existsSync(file)) return emptyLock();
  return parseLock(fs.readFileSync(file, "utf8"), file);
}

function sortKeys<T>(rec: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const k of Object.keys(rec).sort()) out[k] = rec[k]!;
  return out;
}

/** Stable JSON: sorted keys, two-space indent, trailing newline. */
export function serializeLock(lock: Lockfile): string {
  const files: Lockfile["files"] = {};
  for (const file of Object.keys(lock.files).sort()) {
    const langs = sortKeys(lock.files[file]!);
    const clean: Record<string, LockEntry> = {};
    for (const [lang, e] of Object.entries(langs)) {
      clean[lang] = { source: e.source, target: e.target, ...(e.glossary && e.glossary.length ? { glossary: e.glossary } : {}) };
    }
    if (Object.keys(clean).length) files[file] = clean;
  }
  return `${JSON.stringify({ lockfileVersion: 1, files }, null, 2)}\n`;
}
