# tiny-cli

[![CI](https://github.com/acme/tiny-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/acme/tiny-cli/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A small command-line tool that turns `notes.txt` into a clean HTML page.

- [Install](#install)
- [Usage](#usage)
- [FAQ](#faq)

## Install

```bash
npm install -g tiny-cli
```

On Windows you can also use the standalone `tiny.exe` from the [releases page](https://github.com/acme/tiny-cli/releases).

## Usage

```bash
tiny notes.txt --out page.html
```

| Flag | Meaning |
| --- | --- |
| `--out <file>` | Where to write the page |
| `--watch` | Rebuild when the input changes |

> [!TIP]
> Run `tiny --help` to see every flag.

## FAQ

**Does it send my notes anywhere?** No. Everything runs on your machine.

## License

MIT
