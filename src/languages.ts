import path from "node:path";

/** Labels shown in the language bar: each language in its own name. */
const NATIVE: Record<string, string> = {
  en: "English",
  "en-US": "English (US)",
  "en-GB": "English (UK)",
  "zh-CN": "简体中文",
  "zh-Hans": "简体中文",
  "zh-TW": "繁體中文",
  "zh-Hant": "繁體中文",
  "zh-HK": "繁體中文（香港）",
  zh: "中文",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  "es-419": "Español (Latinoamérica)",
  de: "Deutsch",
  fr: "Français",
  it: "Italiano",
  pt: "Português",
  "pt-BR": "Português",
  "pt-PT": "Português (Portugal)",
  ru: "Русский",
  uk: "Українська",
  pl: "Polski",
  nl: "Nederlands",
  tr: "Türkçe",
  ar: "العربية",
  he: "עברית",
  fa: "فارسی",
  hi: "हिन्दी",
  bn: "বাংলা",
  id: "Bahasa Indonesia",
  ms: "Bahasa Melayu",
  vi: "Tiếng Việt",
  th: "ไทย",
  sv: "Svenska",
  da: "Dansk",
  nb: "Norsk bokmål",
  fi: "Suomi",
  cs: "Čeština",
  sk: "Slovenčina",
  el: "Ελληνικά",
  hu: "Magyar",
  ro: "Română",
  bg: "Български",
  ca: "Català",
};

/** Every built-in label, used to recognise a language bar that has no language-suffixed link. */
export const KNOWN_LABELS: ReadonlySet<string> = new Set(Object.values(NATIVE));

/** Names used inside the prompt, where the variant matters. */
const ENGLISH: Record<string, string> = {
  "zh-CN": "Simplified Chinese",
  "zh-Hans": "Simplified Chinese",
  "zh-TW": "Traditional Chinese (Taiwan)",
  "zh-Hant": "Traditional Chinese",
  "zh-HK": "Traditional Chinese (Hong Kong)",
  "pt-BR": "Brazilian Portuguese",
  "pt-PT": "European Portuguese",
  "es-419": "Latin American Spanish",
};

const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/** Canonical BCP 47 form ("pt-br" -> "pt-BR"). Throws on malformed codes. */
export function canonicalLang(code: string): string {
  const trimmed = code.trim();
  if (!LANG_RE.test(trimmed)) throw new Error(`Invalid language code "${code}". Use codes like zh-CN, es, de, pt-BR.`);
  try {
    return Intl.getCanonicalLocales(trimmed)[0] ?? trimmed;
  } catch {
    throw new Error(`Invalid language code "${code}". Use codes like zh-CN, es, de, pt-BR.`);
  }
}

function capitalize(s: string): string {
  return s ? s[0]!.toLocaleUpperCase() + s.slice(1) : s;
}

export function nativeName(code: string, labels: Record<string, string> = {}): string {
  if (labels[code]) return labels[code]!;
  if (NATIVE[code]) return NATIVE[code]!;
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name && name !== code) return capitalize(name);
  } catch {
    // fall through
  }
  return code;
}

export function englishName(code: string): string {
  if (ENGLISH[code]) return ENGLISH[code]!;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    if (name && name !== code) return name;
  } catch {
    // fall through
  }
  return code;
}

/** README.md -> README.de.md, docs/guide.md -> docs/guide.de.md (same folder). */
export function variantPath(sourcePath: string, lang: string): string {
  const ext = path.extname(sourcePath);
  const base = ext ? sourcePath.slice(0, -ext.length) : sourcePath;
  return `${base}.${lang}${ext || ".md"}`;
}

/** Forward-slash path relative to `root`, used as the key in the lockfile. */
export function toKey(root: string, file: string): string {
  return path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
}

export const DEFAULT_LANGUAGES = ["zh-CN", "es", "de", "fr", "it", "pt-BR"];
