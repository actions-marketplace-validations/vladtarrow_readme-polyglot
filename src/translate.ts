import fs from "node:fs";
import path from "node:path";
import { type Config, instructionsFor } from "./config.ts";
import { englishName, toKey, variantPath } from "./languages.ts";
import { type LockEntry, readLock, serializeLock } from "./lock.ts";
import { addAnchors, linkedFragments } from "./markdown/anchors.ts";
import {
  type ProtectOptions,
  type Protected,
  checkStructure,
  cleanOutput,
  collectReferenceLabels,
  hasTranslatableText,
  protect,
  restore,
  verifySpans,
} from "./markdown/protect.ts";
import {
  type Section,
  denormalizeText,
  hashBody,
  joinSections,
  normalizeText,
  sectionLabel,
  splitSections,
} from "./markdown/sections.ts";
import { type ChatMessage, type ChatRequest, type Env, type Provider, ProviderError, createProvider } from "./providers.ts";
import { type SwitcherEntry, renderSwitcher, upsertSwitcher } from "./switcher.ts";

export interface TranslateOptions {
  config: Config;
  cwd: string;
  /** Injected provider (tests). Otherwise one is created from the config when needed. */
  provider?: Provider;
  env?: Env;
  /** Plan only: no requests, no writes. */
  dryRun?: boolean;
  /** Re-translate every section. */
  force?: boolean;
  /** Accept the existing translations as up to date, tracked or not (sections matched by position). */
  adopt?: boolean;
  /** Re-translate existing untracked translations from scratch. */
  overwrite?: boolean;
  log?: (msg: string) => void;
}

export interface SectionFailure {
  section: string;
  problems: string[];
}

export interface LangReport {
  file: string;
  lang: string;
  target: string;
  status: "written" | "unchanged" | "planned" | "skipped";
  translated: number;
  reused: number;
  /** Sections with nothing to translate (only code, links, names), copied as is. */
  copied: number;
  failed: SectionFailure[];
  /** Protected spans checked byte-for-byte in the sections translated this run. */
  spansVerified: number;
  /** Characters sent (or, with dryRun, to be sent) to the model. */
  chars: number;
  note?: string;
}

export interface TranslateReport {
  reports: LangReport[];
  /** Files written (relative to cwd, forward slashes). */
  written: string[];
  requests: number;
  ok: boolean;
  /** Per-file problems (missing source...). */
  errors: string[];
  /** Notes about the source files (language bar inserted, ...). */
  notes: string[];
}

interface Ctx {
  cfg: Config;
  system: string;
  lang: string;
  bar: string;
  popts: ProtectOptions;
  chat: (req: ChatRequest) => Promise<{ text: string; truncated: boolean }>;
  stats: { requests: number; chars: number };
}

type ChunkResult = { ok: true; text: string } | { ok: false; problems: string[] };

function systemPrompt(cfg: Config, lang: string, open: string, close: string): string {
  const from = englishName(cfg.sourceLanguage);
  const to = englishName(lang);
  const extra = instructionsFor(cfg, lang);
  return [
    "You are a professional translator of software documentation.",
    `Translate the user's Markdown from ${from} to ${to}.`,
    `Target language: ${to} (${lang}).`,
    "",
    "Rules:",
    `1. Tokens such as ${open}0${close} or ${open}12${close} stand for code, links, HTML, images and product names. Copy every token exactly once and unchanged, and keep each one where it belongs in the translated sentence.`,
    "2. Keep the Markdown structure: the same headings with the same number of # characters, the same list markers, table pipes, blank lines and line breaks.",
    "3. Do not add or remove links, code, HTML or comments.",
    "4. Translate all other human-language text, including headings, list items, table cells and link text.",
    "5. Reply with the translated Markdown only. Do not wrap it in a code block and do not add notes.",
    ...(extra ? ["", `Style: ${extra}`] : []),
  ].join("\n");
}

function feedback(problems: string[], p: Pick<Protected, "open" | "close">): string {
  return [
    `Your answer was rejected: ${problems.join("; ")}.`,
    `Translate the original text again. Keep every token like ${p.open}0${p.close} exactly once, keep the headings and tables as they are, and reply with the translation only.`,
  ].join(" ");
}

/** Paragraph boundaries where a chunk may end: blank lines followed by a non-indented line. */
function boundaries(text: string): { at: number; len: number }[] {
  return [...text.matchAll(/\n{2,}(?=[^ \t\n])/g)].map((m) => ({ at: m.index!, len: m[0].length }));
}

export function splitChunks(text: string, maxChars: number): { text: string; sep: string }[] {
  if (text.length <= maxChars) return [{ text, sep: "" }];
  const cuts = boundaries(text);
  const out: { text: string; sep: string }[] = [];
  let start = 0;
  let lastCut: { at: number; len: number } | undefined;
  for (const cut of cuts) {
    if (cut.at - start > maxChars && lastCut && lastCut.at > start) {
      out.push({ text: text.slice(start, lastCut.at), sep: text.slice(lastCut.at, lastCut.at + lastCut.len) });
      start = lastCut.at + lastCut.len;
    }
    lastCut = cut;
  }
  if (text.length - start > maxChars && lastCut && lastCut.at > start) {
    out.push({ text: text.slice(start, lastCut.at), sep: text.slice(lastCut.at, lastCut.at + lastCut.len) });
    start = lastCut.at + lastCut.len;
  }
  out.push({ text: text.slice(start), sep: "" });
  return out;
}

function splitInTwo(text: string): { a: string; sep: string; b: string } | null {
  const cuts = boundaries(text);
  if (!cuts.length) return null;
  const mid = text.length / 2;
  const best = cuts.reduce((x, y) => (Math.abs(y.at - mid) < Math.abs(x.at - mid) ? y : x));
  return { a: text.slice(0, best.at), sep: text.slice(best.at, best.at + best.len), b: text.slice(best.at + best.len) };
}

async function translateChunk(input: string, p: Protected, overrides: Map<number, string>, ctx: Ctx, popts: ProtectOptions, depth = 0): Promise<ChunkResult> {
  const source = restore(input, p);
  let messages: ChatMessage[] = [{ role: "user", content: input }];
  let problems: string[] = [];
  for (let attempt = 0; attempt <= ctx.cfg.retries; attempt++) {
    ctx.stats.requests++;
    ctx.stats.chars += input.length;
    let res: { text: string; truncated: boolean };
    try {
      res = await ctx.chat({ system: ctx.system, messages });
    } catch (e) {
      if (e instanceof ProviderError && !e.fatal) {
        problems = [e.message];
        continue;
      }
      throw e;
    }
    if (res.truncated) {
      const halves = depth < 4 ? splitInTwo(input) : null;
      if (halves) {
        const [a, b] = await Promise.all([
          translateChunk(halves.a, p, overrides, ctx, popts, depth + 1),
          translateChunk(halves.b, p, overrides, ctx, { ...popts, frontMatter: false }, depth + 1),
        ]);
        if (a.ok && b.ok) return { ok: true, text: a.text + halves.sep + b.text };
        return { ok: false, problems: [...(a.ok ? [] : a.problems), ...(b.ok ? [] : b.problems)] };
      }
      problems = ["the answer was cut off at the output-token limit (raise maxOutputTokens or lower maxChars)"];
      continue;
    }
    const out = cleanOutput(res.text, p);
    problems = checkStructure(input, out, p);
    if (!problems.length) {
      const restored = restore(out, p, overrides);
      problems = verifySpans(source, restored, popts);
      if (!problems.length) return { ok: true, text: restored };
    }
    messages = [
      { role: "user", content: input },
      { role: "assistant", content: res.text },
      { role: "user", content: feedback(problems, p) },
    ];
  }
  return { ok: false, problems };
}

type SectionOutcome =
  | { ok: true; body: string; copied: boolean; spans: number }
  | { ok: false; problems: string[] };

async function translateSection(s: Section, ctx: Ctx): Promise<SectionOutcome> {
  const popts: ProtectOptions = { ...ctx.popts, frontMatter: s.index === 0 };
  const p = protect(s.body, popts);
  const overrides = new Map<number, string>();
  p.kinds.forEach((k, id) => {
    if (k === "switcher") overrides.set(id, ctx.bar);
  });
  const verifiable = p.kinds.filter((k) => k !== "switcher" && k !== "glossary").length;
  if (!hasTranslatableText(p)) return { ok: true, body: restore(p.text, p, overrides), copied: true, spans: verifiable };

  const chunks = splitChunks(p.text, ctx.cfg.maxChars);
  const results = await Promise.all(
    chunks.map((c, k) => translateChunk(c.text, p, overrides, ctx, k === 0 ? popts : { ...popts, frontMatter: false })),
  );
  const problems = results.flatMap((r) => (r.ok ? [] : r.problems));
  if (problems.length) return { ok: false, problems };
  const body = results.map((r, k) => (r as { text: string }).text + chunks[k]!.sep).join("");
  return { ok: true, body, copied: false, spans: verifiable };
}

function createLimiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    if (active >= n) return;
    const run = queue.shift();
    if (run) run();
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active++;
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
}

function sortedUnique(xs: string[]): string[] {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort();
}

/** Map from source-section hash to the translated body that was made from it. */
function reuseMap(entry: LockEntry, targetSections: Section[]): { map: Map<string, string>; aligned: boolean } {
  const map = new Map<string, string>();
  if (targetSections.length === entry.source.length) {
    entry.source.forEach((h, i) => {
      if (h && !map.has(h)) map.set(h, targetSections[i]!.body);
    });
    return { map, aligned: true };
  }
  const byHash = new Map<string, string>();
  for (const t of targetSections) if (!byHash.has(t.hash)) byHash.set(t.hash, t.body);
  entry.target.forEach((th, i) => {
    const h = entry.source[i];
    const body = byHash.get(th);
    if (h && body !== undefined && !map.has(h)) map.set(h, body);
  });
  return { map, aligned: false };
}

interface Plan {
  lang: string;
  targetKey: string;
  targetPath: string;
  existing?: string;
  bodies: (string | undefined)[];
  todo: number[];
  skip?: string;
  note?: string;
}

export async function translate(opts: TranslateOptions): Promise<TranslateReport> {
  const cfg = opts.config;
  const cwd = opts.cwd;
  const log = opts.log ?? (() => {});
  const lockPath = path.resolve(cwd, cfg.lockfile);
  const lock = readLock(lockPath);
  const lockBefore = fs.existsSync(lockPath) ? serializeLock(lock) : "";
  const glossary = sortedUnique(cfg.glossary);
  const limiter = createLimiter(cfg.concurrency);
  let provider = opts.provider;
  let fatal: unknown;
  const chat = (req: ChatRequest) =>
    limiter(async () => {
      if (fatal) throw fatal;
      try {
        return await provider!.chat(req);
      } catch (e) {
        if (!(e instanceof ProviderError) || e.fatal) fatal ??= e;
        throw e;
      }
    });

  const report: TranslateReport = { reports: [], written: [], requests: 0, ok: true, errors: [], notes: [] };
  const pendingWrites: { path: string; key: string; content: string }[] = [];

  for (const file of cfg.files) {
    const srcPath = path.resolve(cwd, file);
    const key = toKey(cwd, file);
    if (!fs.existsSync(srcPath)) {
      report.errors.push(`${key}: file not found`);
      report.ok = false;
      continue;
    }
    const raw = fs.readFileSync(srcPath, "utf8");
    const norm = normalizeText(raw);
    const entries: SwitcherEntry[] = [
      { lang: cfg.sourceLanguage, file: key },
      ...cfg.languages.map((l) => ({ lang: l, file: variantPath(key, l) })),
    ];
    const barFor = (lang: string) => renderSwitcher({ entries, current: lang, labels: cfg.labels });

    const up = upsertSwitcher(norm.text, barFor(cfg.sourceLanguage), cfg.switcher);
    const srcText = up.text;
    if (up.changed) {
      report.notes.push(`${key}: language bar ${up.action}`);
      pendingWrites.push({ path: srcPath, key, content: denormalizeText(srcText, norm.eol, norm.bom) });
    }

    const sections = splitSections(srcText);
    const refs = collectReferenceLabels(srcText);
    const linked = linkedFragments(srcText);
    const fileLocks = (lock.files[key] ??= {});

    const plans: Plan[] = cfg.languages.map((lang) => {
      const targetKey = variantPath(key, lang);
      const targetPath = path.resolve(cwd, targetKey);
      const plan: Plan = { lang, targetKey, targetPath, bodies: new Array(sections.length).fill(undefined), todo: [] };
      const entry = fileLocks[lang];
      if (fs.existsSync(targetPath)) {
        plan.existing = fs.readFileSync(targetPath, "utf8");
        const tSections = splitSections(normalizeText(plan.existing).text);
        if (opts.force) {
          // translate everything
        } else if (opts.adopt) {
          if (tSections.length !== sections.length) {
            plan.skip = `cannot adopt: ${targetKey} has ${tSections.length} sections, ${key} has ${sections.length}`;
          } else {
            tSections.forEach((t, i) => (plan.bodies[i] = t.body));
            plan.note = "adopted existing translation";
          }
        } else if (entry) {
          const { map, aligned } = reuseMap(entry, tSections);
          if (!aligned) plan.note = "section structure changed since last sync; unmatched sections are re-translated";
          const prev = new Set(entry.glossary ?? []);
          const changedTerms = [...glossary.filter((t) => !prev.has(t)), ...[...prev].filter((t) => !glossary.includes(t))];
          sections.forEach((s, i) => {
            const hit = map.get(s.hash);
            if (hit !== undefined && !changedTerms.some((t) => s.body.includes(t))) plan.bodies[i] = hit;
          });
        } else if (!opts.overwrite) {
          plan.skip = `${targetKey} exists but is not in ${cfg.lockfile}; run with --adopt to keep it as is, or --overwrite to re-translate it`;
        }
      }
      if (!plan.skip) plan.todo = sections.map((_, i) => i).filter((i) => plan.bodies[i] === undefined);
      return plan;
    });

    const needsModel = !opts.dryRun && plans.some((pl) => !pl.skip && pl.todo.some((i) => hasTranslatableText(protect(sections[i]!.body, { frontMatter: i === 0, glossary, referenceLabels: refs }))));
    if (needsModel && !provider) provider = createProvider(cfg, opts.env ?? process.env, log);

    const outcomes = await Promise.all(
      plans.map(async (plan) => {
        if (plan.skip) return new Map<number, SectionOutcome>();
        const stats = { requests: 0, chars: 0 };
        const results = new Map<number, SectionOutcome>();
        const probe = protectOpts(glossary, refs);
        if (opts.dryRun) {
          for (const i of plan.todo) {
            const p = protect(sections[i]!.body, { ...probe, frontMatter: i === 0 });
            if (hasTranslatableText(p)) {
              stats.chars += p.text.length;
              stats.requests++;
            }
          }
          (plan as Plan & { stats?: typeof stats }).stats = stats;
          return results;
        }
        const ctx: Ctx = {
          cfg,
          system: "",
          lang: plan.lang,
          bar: barFor(plan.lang),
          popts: probe,
          chat,
          stats,
        };
        await Promise.all(
          plan.todo.map(async (i) => {
            const s = sections[i]!;
            const p0 = protect(s.body, { ...probe, frontMatter: i === 0 });
            const local: Ctx = { ...ctx, system: systemPrompt(cfg, plan.lang, p0.open, p0.close) };
            try {
              results.set(i, await translateSection(s, local));
            } catch (e) {
              results.set(i, { ok: false, problems: [(e as Error).message] });
            }
          }),
        );
        (plan as Plan & { stats?: typeof stats }).stats = stats;
        return results;
      }),
    );
    if (fatal) throw fatal;

    plans.forEach((plan, k) => {
      const stats = (plan as Plan & { stats?: { requests: number; chars: number } }).stats ?? { requests: 0, chars: 0 };
      if (!opts.dryRun) report.requests += stats.requests;
      const rep: LangReport = {
        file: key,
        lang: plan.lang,
        target: plan.targetKey,
        status: "unchanged",
        translated: 0,
        reused: 0,
        copied: 0,
        failed: [],
        spansVerified: 0,
        chars: stats.chars,
        ...(plan.note ? { note: plan.note } : {}),
      };
      report.reports.push(rep);
      if (plan.skip) {
        rep.status = "skipped";
        rep.note = plan.skip;
        report.ok = false;
        return;
      }
      if (opts.dryRun) {
        rep.status = "planned";
        rep.translated = stats.requests;
        rep.copied = plan.todo.length - stats.requests;
        rep.reused = sections.length - plan.todo.length;
        return;
      }
      const results = outcomes[k]!;
      const failedIdx = new Set<number>();
      const bodies = sections.map((s, i) => {
        if (plan.bodies[i] !== undefined) {
          rep.reused++;
          return plan.bodies[i]!;
        }
        const r = results.get(i);
        if (r && r.ok) {
          if (r.copied) rep.copied++;
          else rep.translated++;
          rep.spansVerified += r.spans;
          return r.body;
        }
        failedIdx.add(i);
        rep.failed.push({ section: sectionLabel(s), problems: r && !r.ok ? r.problems : ["not translated"] });
        return s.body;
      });
      if (failedIdx.size) report.ok = false;
      if (failedIdx.size === plan.todo.length && plan.todo.length > 0 && plan.existing === undefined) {
        rep.status = "skipped";
        rep.note = "every section failed; nothing written";
        return;
      }
      const anchored = addAnchors(bodies, sections, linked);
      const parts = sections.map((s, i) => ({ body: anchored[i]!, trailing: s.trailing }));
      const text = upsertSwitcher(joinSections(parts), barFor(plan.lang), cfg.switcher).text;
      const entry: LockEntry = {
        source: sections.map((s, i) => (failedIdx.has(i) ? null : s.hash)),
        target: parts.map((pt) => hashBody(pt.body)),
        ...(glossary.length ? { glossary } : {}),
      };
      fileLocks[plan.lang] = entry;
      const content = denormalizeText(text, norm.eol);
      if (content !== plan.existing) {
        rep.status = "written";
        pendingWrites.push({ path: plan.targetPath, key: plan.targetKey, content });
      }
    });
  }

  if (!opts.dryRun) {
    for (const w of pendingWrites) {
      fs.mkdirSync(path.dirname(w.path), { recursive: true });
      fs.writeFileSync(w.path, w.content, "utf8");
      report.written.push(w.key);
    }
    const lockText = serializeLock(lock);
    if (lockText !== lockBefore && Object.keys(lock.files).some((f) => Object.keys(lock.files[f]!).length)) {
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      fs.writeFileSync(lockPath, lockText, "utf8");
      report.written.push(toKey(cwd, cfg.lockfile));
    }
  }
  return report;
}

function protectOpts(glossary: string[], refs: Set<string>): ProtectOptions {
  return { glossary, referenceLabels: refs };
}
