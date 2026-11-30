# Contributing

Thanks for helping. Bug reports with a small Markdown sample that breaks are the most useful contribution.

## Setup

You need [Bun](https://bun.sh) 1.3 or newer for development. Users only need Node.js 20 or newer.

```bash
bun install
bun test            # unit tests + end-to-end tests of the bundled CLI and Action
bun run typecheck
bun run build       # writes dist/cli.js and dist/action.js
```

The end-to-end tests run `node dist/cli.js` and `node dist/action.js`, so build before testing. They use a local mock of the OpenAI, Anthropic and Gemini APIs (`test/mock-llm.ts`) and never call a real model. You can start the mock by hand with `bun test/mock-llm.ts 8787` and point the CLI at `http://127.0.0.1:8787/v1`.

## Rules for changes

- `dist/` is committed (the Action and `npx github:` run it directly). Rebuild and commit it with your change; CI fails if it is out of date.
- Keep zero runtime dependencies.
- Anything that changes how text is protected or checked needs a test in `test/markdown.test.ts`, ideally with the Markdown that broke.
- To check protection on real files without a model: `bun scripts/corpus-check.ts <folder-with-md-files>`.
- Windows and Linux are both first-class: CI runs on `ubuntu-latest` and `windows-latest`.
- If you change `README.md`, update the translations too (`readme-polyglot translate`, or edit them by hand and run `node dist/cli.js translate --adopt`), and make sure `node dist/cli.js check --strict` passes.

## Pull requests

Keep them focused, describe the problem they solve, and include a test. By contributing you agree that your contribution is licensed under the MIT License.
