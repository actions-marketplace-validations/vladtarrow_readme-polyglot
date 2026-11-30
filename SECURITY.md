# Security

## What readme-polyglot reads, writes and sends

- **Reads:** the source Markdown files you name (default `README.md`), their translations (`README.<lang>.md`), `.readme-polyglot.json` and `readme-polyglot.lock.json`.
- **Writes:** the translations, the lockfile, and the language bar line in the source file. Nothing else.
- **Network:** only requests to the model endpoint you configure (OpenAI-compatible, Anthropic or Gemini API). The text sent is the section being translated, with code, links and markup replaced by placeholders. There is no telemetry, update check or analytics.
- **GitHub Action:** in addition, it runs `git` in the workspace (fetch, add, write-tree, commit-tree, push to its own branch) and calls the GitHub REST API to find and open the translation pull request. It never pushes to the branch the workflow runs on and never force-pushes.

## API keys

- Keys are read from environment variables only (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, or the variable named by `--api-key-env`). There is deliberately no flag that takes a key, so keys do not end up in shell history or process lists.
- Keys are sent only as request headers to the configured endpoint and are never logged or written to disk. The endpoint can come from `.readme-polyglot.json`, so treat changes to `baseUrl` in that file like any change that could redirect a secret.
- The Action registers the `api-key` input as a secret mask (`::add-mask::`) before doing anything else.

## Model output is untrusted

A model can be wrong, and a README can contain text that tries to steer it (prompt injection). readme-polyglot limits what a bad answer can do:

- Code blocks, inline code, URLs, link targets, images, HTML, front matter and reference definitions never reach the model as text. They are restored from the original bytes.
- Every answer is checked: each placeholder must appear exactly once, headings and table rows must match, and the restored text must contain exactly the source's protected spans. An answer that adds a link, an image, HTML or code that is not in the source is rejected.
- A section that keeps failing keeps the source text, is marked stale in the lockfile, and the run exits with code 1.
- The Action opens a pull request for review instead of committing to your branch.

What the checks cannot catch: a translation that is wrong or misleading in its wording, or one that attaches an existing link to different words (the set of links is checked, not which words carry them). Review translation pull requests like any other change.

## Workflow permissions

The Action needs `contents: write` (to push its branch) and `pull-requests: write` (to open the PR). Run it on `push` or `workflow_dispatch`, not on `pull_request_target`, and do not expose your LLM key to workflows that run code from forks. Pin the Action to a release tag or a commit SHA.

## Reporting a vulnerability

Please report security problems privately through GitHub's "Report a vulnerability" button on the repository's Security tab, not in a public issue. You should get an answer within a week.
