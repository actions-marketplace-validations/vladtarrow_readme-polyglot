import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Config, resolveConfig } from "../src/config.ts";
import type { ChatRequest, ChatResult, Provider } from "../src/providers.ts";
import { fakeTranslate } from "./mock-llm.ts";

export function tempDir(prefix = "rp-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function write(dir: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text, "utf8");
}

export function read(dir: string, file: string): string {
  return fs.readFileSync(path.join(dir, file), "utf8");
}

export function config(over: Partial<Config> = {}): Config {
  return resolveConfig({ languages: ["de", "zh-CN"], model: "mock", retryBaseMs: 1, ...over });
}

export interface FakeProvider extends Provider {
  calls: ChatRequest[];
  /** Changes the answer for a request; return undefined to use the default fake translation. */
  hook?: (req: ChatRequest, attempt: number) => ChatResult | undefined;
}

/** In-process provider that "translates" like the mock server: "[de] " before every line with words. */
export function fakeProvider(): FakeProvider {
  const attempts = new Map<string, number>();
  const p: FakeProvider = {
    name: "fake",
    model: "fake",
    host: "local",
    calls: [],
    async chat(req) {
      p.calls.push(req);
      const first = req.messages[0]!.content;
      const n = (attempts.get(first) ?? 0) + 1;
      attempts.set(first, n);
      const hooked = p.hook?.(req, n);
      if (hooked) return hooked;
      const lang = /Target language: .*\(([^)]+)\)\./.exec(req.system)?.[1] ?? "xx";
      return { text: fakeTranslate(first, lang), truncated: false };
    },
  };
  return p;
}

export const SAMPLE = `# tiny-cli

A small tool that turns \`input.txt\` into pretty output. Read [the guide](docs/guide.md).

## Install

\`\`\`bash
npm install -g tiny-cli
\`\`\`

## Usage

Run \`tiny --help\` to see every flag.

| Flag | Meaning |
| --- | --- |
| \`-q\` | Quiet mode |

## License

MIT
`;
