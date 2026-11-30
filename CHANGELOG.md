# Changelog

## 0.1.1 (2026-11-30)

- Releases: pushing a `v*` tag runs tests and creates a GitHub Release with notes from this changelog and the bundled CLI attached as `readme-polyglot.mjs`.
- Docs and examples now pin the Action to `vladtarrow/readme-polyglot@v0.1.1`.

## 0.1.0 (2026-11-30)

First release.

- `translate`: splits Markdown at headings, hashes each section and sends only new or changed sections to the model. Results are cached as hashes in a committed `readme-polyglot.lock.json`.
- Protection: front matter, fenced and indented code, inline code, URLs, link targets, images, badges, HTML, reference definitions, footnotes, GitHub alerts, math, entities, emoji shortcodes and glossary terms become placeholders and are verified byte for byte after translation. Answers that drop, change or add any of them are retried with feedback; a section that keeps failing keeps the source text and stays marked stale.
- Providers: any OpenAI-compatible API (including local servers such as Ollama and llama.cpp), Anthropic and Gemini. Keys come from environment variables only.
- `check`: exits 1 when a translation is missing, untracked or stale, or a language bar is out of date. No model calls.
- `switcher`: inserts or updates the language bar in the source and every translation.
- In-page links such as `[Install](#install)` keep working in translations: linked headings get an anchor with the original slug.
- Hand edits to translated sections are kept until the source section changes. `--adopt` takes over existing translations.
- GitHub Action (`node24`): `mode: pr` opens or updates a translation pull request on a bot branch that only moves forward; `mode: check` fails stale translations.
