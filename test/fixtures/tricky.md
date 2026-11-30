---
title: Tricky README
tags: [docs, i18n]
---

<p align="center">
  <img src="docs/logo.svg" alt="logo" width="120">
</p>

# tiny-cli

[![CI](https://github.com/acme/tiny-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/acme/tiny-cli/actions/workflows/ci.yml) [![npm][npm-badge]][npm] ![License](https://img.shields.io/badge/license-MIT-blue)

A small tool that turns `input.txt` into **pretty output**. Read [the guide](docs/guide.md "Guide") or the [FAQ][faq], and see https://example.com/tiny_(cli).

> [!WARNING]
> Version 2 renames `--out` to `--output` :warning: &mdash; see [^1].

## Install

```bash
npm install -g tiny-cli
# this is a comment, not a heading
```

~~~powershell
irm https://example.com/install.ps1 | iex
~~~

1. Download the archive.

    It contains `tiny.exe` and a README.

2. Run it:

   ```sh
   tiny --help
   ```

## Usage

| Flag | Meaning |
| --- | :--- |
| `-o`, `--output` | Where to write \| the result |
| `-q` | Quiet mode |

- [ ] Write docs
- [x] Ship v1

Price: $5 or $10, math $E = mc^2$ stays.

    indented code block
    stays as is

<details>
<summary>Advanced options</summary>

Set `TINY_HOME` to change the cache folder.

</details>

<!-- maintainers:
## this heading is inside a comment
-->

### Escapes and HTML

Use \*literal stars\* and <kbd>Ctrl</kbd>+<kbd>C</kbd> to stop. Email <hello@example.com> or visit <https://example.com>.

$$
\int_0^1 x\,dx
$$

Footnote text lives below.[^note]

[^1]: Breaking change in 2.0.
[^note]: Another footnote.

[faq]: https://example.com/faq
[npm]: https://www.npmjs.com/package/tiny-cli
[npm-badge]: https://img.shields.io/npm/v/tiny-cli
