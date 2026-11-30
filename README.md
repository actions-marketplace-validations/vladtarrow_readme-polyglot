**English** | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# readme-polyglot

Keep your README in 7+ languages in sync: a CLI and a GitHub Action that re-translate only the sections you changed, with any LLM, and never let the model touch your code blocks.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/readme-polyglot/actions/workflows/ci.yml)

![Terminal session: translate a README into six languages, edit one sentence, check fails, translate sends one request per language, check passes](docs/demo.svg)

The picture is real output of `node dist/cli.js` on [examples/sample/README.md](examples/sample/README.md). The model in it is the local mock server from the test suite, so no request left the machine. Regenerate it with `bun run demo`.

## Quick start

You need Node.js 20 or newer. The default target languages are `zh-CN,es,de,fr,it,pt-BR`; change them with `--to`.

Windows PowerShell:

```powershell
$env:OPENAI_API_KEY = "sk-..."
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

macOS / Linux:

```bash
export OPENAI_API_KEY=sk-...
npx -y github:vladtarrow/readme-polyglot translate README.md --model gpt-4.1-mini
npx -y github:vladtarrow/readme-polyglot check
```

Commit the new `README.<lang>.md` files and `readme-polyglot.lock.json`. Next time, only the sections you changed are sent. Add `--dry-run` to see what would be sent, and how many characters, without calling a model.

Other providers work the same way:

```bash
# Local model through Ollama, llama.cpp or LM Studio (OpenAI-compatible, no key needed)
npx -y github:vladtarrow/readme-polyglot translate --base-url http://localhost:11434/v1 --model qwen2.5:7b --concurrency 1

# Anthropic (ANTHROPIC_API_KEY) or Gemini (GEMINI_API_KEY)
npx -y github:vladtarrow/readme-polyglot translate --provider anthropic --model claude-haiku-5-5
npx -y github:vladtarrow/readme-polyglot translate --provider gemini --model gemini-2.5-flash
```

## GitHub Action

When `README.md` changes on `main`, the Action re-translates the changed sections and opens a pull request (or updates the open one) from the branch `readme-polyglot/main`.

```yaml
# .github/workflows/translate-readme.yml
name: Translate README
on:
  push:
    branches: [main]
    paths: [README.md, .readme-polyglot.json]
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
jobs:
  translate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: vladtarrow/readme-polyglot@v0.1.0
        with:
          model: gpt-4.1-mini
          api-key: ${{ secrets.LLM_API_KEY }}
```

Two settings in your repository: add the secret `LLM_API_KEY`, and turn on Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

| Input | Default | Meaning |
| --- | --- | --- |
| `mode` | `pr` | `pr` opens or updates a pull request; `check` fails when a translation is missing or stale (no model calls) |
| `languages` | from the config file | Target languages, e.g. `zh-CN,es,de,fr,it,pt-BR` |
| `provider` | `openai` | `openai` (any OpenAI-compatible API), `anthropic` or `gemini` |
| `model` | from the config file | Model name |
| `base-url` | provider default | API base URL, e.g. OpenRouter or a self-hosted server |
| `api-key` | none | LLM key; pass a secret |
| `files` | `README.md` | Source files, comma-separated |
| `github-token` | `github.token` | Token for the GitHub API |

More examples, including a check-only workflow for repositories that translate locally: [examples/](examples/).

## Features

- **Incremental.** Each section between two headings is hashed. Only new or changed sections go to the model; moving or deleting a section costs nothing.
- **Code blocks untouched.** Front matter, fenced and indented code, inline code, URLs, link targets, images, badges, HTML, reference definitions, footnotes, GitHub alerts, math and emoji shortcodes are replaced by placeholders before the text is sent, and checked byte for byte when it comes back.
- **Answers are verified.** Every placeholder must come back exactly once, with the same headings and table rows. A wrong answer is retried with the reason; a section that keeps failing keeps the source text and stays marked stale.
- **Any LLM.** Any OpenAI-compatible API (OpenAI, OpenRouter, DeepSeek, Groq, a local Ollama, llama.cpp, LM Studio or vLLM server), Anthropic or Gemini. Keys come from environment variables only.
- **Glossary.** Product names and terms you list stay exactly as written.
- **Language bar.** The `**English** | [简体中文](README.zh-CN.md) | …` line is inserted and kept up to date in every file.
- **Tables of contents keep working.** A linked heading such as `[Install](#install)` gets an anchor with the original name in each translation.
- **Your edits stay.** Fix a translation by hand and it is kept until the English section changes, as long as the headings still match (`check` fails if they don't). Existing translations can be taken over with `--adopt`.
- **CI check.** `check` exits 1 when a translation is missing or stale, without calling a model.
- **Windows first-class.** CRLF and LF checkouts hash the same; CI runs the tests on Windows and Linux.
- **Small.** One JavaScript file, zero dependencies, no telemetry.

## How it works

1. `README.md` is split at every heading (`#` to `######`) outside code blocks. Each section gets a SHA-256 hash of its text (line endings and the language bar do not count).
2. `readme-polyglot.lock.json` stores hashes only: per language, the hash of each source section the translation was made from, and of each translated section as written.
3. For each language, sections whose hash is in the lockfile reuse the existing translation. The rest are sent to the model, in chunks of up to 6,000 characters.
4. Before sending, everything that must not change becomes a placeholder:

   ```text
   Run `npm i -g tiny-cli`, then read [the guide](docs/guide.md).
   Run ⟦0⟧, then read [the guide]⟦1⟧.
   ```

5. The answer is accepted only if each placeholder appears exactly once, headings and table rows match, and the restored text contains exactly the source's code, links and markup. Otherwise the model gets the reason and another try (2 retries by default).
6. The translations, the language bars and the lockfile are written. In the Action, they go to a pull request.

The lockfile is small and diff-friendly. An excerpt from the demo run above:

```jsonc
{
  "lockfileVersion": 1,
  "files": {
    "README.md": {
      "de": {
        // one hash per section, first 3 of 6 shown
        "source": ["e3b0c44298fc1c14", "3c547dc13530f2c7", "2fa4283e6b03d599"],
        "target": ["e3b0c44298fc1c14", "4df52a275d290f4a", "f84792dbab74a57f"]
      }
    }
  }
}
```

Settings can live in `.readme-polyglot.json`; command-line flags override them:

```json
{
  "languages": ["zh-CN", "es", "de", "fr", "it", "pt-BR"],
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "glossary": ["readme-polyglot", "GitHub Actions"],
  "instructions": { "de": "Address the reader with du." }
}
```

Run `readme-polyglot --help` for every option.

## Comparison with alternatives

These tools are good at what they do; the table is about fit, not ranking. Star counts are from 2026-11-30.

| | readme-polyglot | [Co-op Translator](https://github.com/Azure/co-op-translator) | [Lingo.dev](https://github.com/lingodotdev/lingo.dev) | [gpt-translate](https://github.com/3ru/gpt-translate) | [readme-ai](https://github.com/eli64s/readme-ai) |
| --- | --- | --- | --- | --- | --- |
| Job | Keep `README.<lang>.md` in sync with `README.md` | Translate Markdown, notebooks and image text across a repository | Localization platform with engines, glossaries and AI reviewers; CLI for 18 file formats | Translate files when someone comments `/gpt-translate` | Generate a README from your code |
| After an edit, re-translates | Changed sections only | The whole changed file (per its README) | Not compared here | The files named in the comment | Not a translator |
| Models | Any OpenAI-compatible API, including local servers; Anthropic; Gemini | Azure OpenAI, OpenAI, Anthropic | Models configured in engines hosted by Lingo.dev | OpenAI, Azure, Anthropic, Gemini, Groq, Mistral and more | OpenAI, Anthropic, Gemini, Ollama, or an offline mode |
| Runs as | One JS file: CLI and GitHub Action | Python package: CLI, Action, MCP server, container | CLI, GitHub App and API (Lingo.dev account) | GitHub Action | Python CLI |
| Output | `README.<lang>.md` next to the source, with a language bar | A `translations/<lang>/` tree with rewritten links | Per its configuration | The path you give | `README.md` |
| Stars | new | 674 | 5,396 | 250 | 3,016 |

Pick Co-op Translator for large course-style repositories with notebooks and images, Lingo.dev for product localization run by a team, readme-ai to write the first README, and readme-polyglot to keep a README and its translations side by side and cheap to update.

## FAQ

**Is my README sent anywhere?**
Only to the model endpoint you configure, and only the sections that need translating, with code, links and markup replaced by placeholders. With a local server nothing leaves your machine. There is no telemetry.

**Where does my API key go?**
It is read from an environment variable and sent only as a request header to that endpoint. There is no command-line flag for keys, so they do not end up in shell history. The Action masks the key in logs. See [SECURITY.md](SECURITY.md).

**Can the model break my code or links?**
It never sees them as text. If an answer drops, changes or adds a placeholder, a link, HTML or code, it is rejected and retried. A section that keeps failing keeps the English text, the run exits with code 1, and `check` reports it until it is fixed. It can still attach an existing link to different words, so read the wording before merging.

**How good are the translations?**
That depends on the model you choose. readme-polyglot checks structure, not wording, and makes no claim about translation quality. Review the pull request; your fixes are kept.

**What does it cost?**
Only new and changed sections are sent. `--dry-run` prints the number of characters per language before any request.

**Does it work with Ollama, llama.cpp or LM Studio?**
They serve OpenAI-compatible APIs, which is what the `openai` provider speaks. The test suite runs against a mock of that API; no local model was available on the build machine, so this setup has not been tried against a real local server. Use `--concurrency 1`, and lower `--max-chars` if the model's context window is small.

**Do translated READMEs bring more users?**
There is a correlation, not proof. Among 27 AI repositories analyzed on 2026-11-29 (stargazer locations from OSS Insight), the median share of China among stargazers who list a location was 44.1% for the 11 whose README links a Chinese version, and 23.5% for the 16 without one.

**I already have translations. Will they be overwritten?**
No. Untracked files are skipped until you choose: `--adopt` keeps them as they are (they must have the same headings as the source), `--overwrite` translates them again.

**Why does my CI not run on the translation pull request?**
GitHub does not start workflows for pull requests created with the default `GITHUB_TOKEN`. Pass a personal access token or a GitHub App token to `actions/checkout` (`token:`) and to this Action (`github-token:`) if you need that.

**What are the limits?**
Sections are split at `#` headings only; underlined (setext) headings do not start a section. Front matter, HTML attribute values and image alt text are not translated. Translations are written next to the source file (`README.de.md`), not into a separate folder. One source language per file.

## Contributing

Bug reports with a small Markdown sample that breaks are very welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup (`bun install`, `bun test`) and rules.

## License

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Credits

- [Co-op Translator](https://github.com/Azure/co-op-translator) by Microsoft, for the idea of treating translations as versioned files tracked by source hashes.
- [github-slugger](https://github.com/Flet/github-slugger), whose rules the heading anchors follow.
- [Lingo.dev](https://github.com/lingodotdev/lingo.dev), [gpt-translate](https://github.com/3ru/gpt-translate) and [readme-ai](https://github.com/eli64s/readme-ai), which showed how many people want multilingual documentation.
- Star data in the FAQ: [OSS Insight](https://ossinsight.io).
