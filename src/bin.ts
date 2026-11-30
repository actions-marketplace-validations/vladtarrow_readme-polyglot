#!/usr/bin/env node
import { main } from "./cli.ts";

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`readme-polyglot: ${(e as Error)?.stack ?? String(e)}\n`);
    process.exitCode = 2;
  },
);
