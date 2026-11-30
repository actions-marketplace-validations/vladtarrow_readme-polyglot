import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dir, "..");
export const CLI = path.join(ROOT, "dist", "cli.js");
export const ACTION = path.join(ROOT, "dist", "action.js");

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** Environment without real API keys, so a test can never reach a paid API. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (/API_KEY$|_BASE_URL$|^GITHUB_|^INPUT_|^RUNNER_/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, NO_COLOR: "1", ...extra };
}

/** Runs a script with the real `node` binary (not bun), asynchronously so in-process mock servers keep serving. */
export function runNode(script: string, args: string[], cwd: string, env: Record<string, string>): Promise<Run> {
  if (!fs.existsSync(script)) throw new Error(`${script} is missing: run "bun run build" first`);
  return new Promise((resolve, reject) => {
    const child = spawn("node", [script, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"], shell: false });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}
