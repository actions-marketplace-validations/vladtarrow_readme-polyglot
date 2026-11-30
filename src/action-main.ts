import { run } from "./action.ts";

run().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stdout.write(`::error::${String((e as Error)?.stack ?? e).replace(/\n/g, "%0A")}\n`);
    process.exitCode = 1;
  },
);
