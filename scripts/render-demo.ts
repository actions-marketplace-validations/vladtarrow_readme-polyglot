/**
 * Records a real session of the bundled CLI (node dist/cli.js) against the local mock LLM
 * (test/mock-llm.ts) on examples/sample/README.md, and renders it as docs/demo.svg.
 * Nothing in the picture is typed by hand: every output line comes from the run below.
 *
 * Usage: bun run build && bun run demo
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startMock } from "../test/mock-llm.ts";

const root = path.resolve(import.meta.dir, "..");
const cli = path.join(root, "dist", "cli.js");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "rp-demo-"));
fs.copyFileSync(path.join(root, "examples", "sample", "README.md"), path.join(work, "README.md"));

const mock = await startMock();
fs.writeFileSync(
  path.join(work, ".readme-polyglot.json"),
  JSON.stringify({ languages: ["zh-CN", "es", "de", "fr", "it", "pt-BR"], baseUrl: `${mock.url}/v1`, model: "mock" }, null, 2),
);

function run(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: "1" };
    for (const k of Object.keys(env)) if (/API_KEY$/.test(k)) delete env[k];
    const child = spawn("node", [cli, ...args], { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, out: out.replace(/\r/g, "").replace(/\n$/, "") }));
  });
}

type Line = { text: string; kind: "cmd" | "out" | "note" };
const lines: Line[] = [];
async function step(args: string[]) {
  lines.push({ text: `$ readme-polyglot ${args.join(" ")}`, kind: "cmd" });
  const r = await run(args);
  for (const l of r.out.split("\n")) lines.push({ text: l, kind: "out" });
  if (args[0] === "check") lines.push({ text: `exit code ${r.code}`, kind: "note" });
  return r;
}

const first = await step(["translate"]);
const requestsFirst = mock.requests.length;
lines.push({ text: "", kind: "out" });
lines.push({ text: "# now edit one sentence in the FAQ section of README.md", kind: "note" });
const readme = path.join(work, "README.md");
fs.writeFileSync(readme, fs.readFileSync(readme, "utf8").replace("Everything runs on your machine.", "Everything runs locally."));
const stale = await step(["check"]);
lines.push({ text: "", kind: "out" });
mock.reset();
const second = await step(["translate"]);
const requestsSecond = mock.requests.length;
lines.push({ text: "", kind: "out" });
const ok = await step(["check"]);
await mock.close();

if (first.code !== 0 || stale.code !== 1 || second.code !== 0 || ok.code !== 0) {
  console.error(lines.map((l) => l.text).join("\n"));
  throw new Error("demo run did not behave as expected");
}

// ---- render
// Non-breaking spaces keep the columns aligned in every SVG renderer (plain spaces get collapsed).
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&#160;");
const font = 13;
const lineH = 19;
const charW = 7.83;
const padX = 18;
const top = 44;
const width = Math.ceil(Math.max(...lines.map((l) => l.text.length)) * charW + padX * 2);
const height = top + lines.length * lineH + 40;
const color = (l: Line) => {
  if (l.kind === "cmd") return "#e6edf3";
  if (l.kind === "note") return "#7d8590";
  if (/FAILED|stale|need work/.test(l.text)) return "#ff7b72";
  if (/up to date|\bok\b/.test(l.text)) return "#3fb950";
  return "#c9d1d9";
};
const body = lines
  .map((l, i) => {
    const y = top + i * lineH;
    const text = l.kind === "cmd" ? `<tspan fill="#3fb950">$</tspan>${esc(l.text.slice(1))}` : esc(l.text);
    return `  <text x="${padX}" y="${y}" fill="${color(l)}"${l.kind === "cmd" ? ' font-weight="bold"' : ""}>${text}</text>`;
  })
  .join("\n");
const caption = `Real output of node dist/cli.js on examples/sample/README.md. The LLM is the local mock server (test/mock-llm.ts). Regenerate: bun run demo`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Terminal session: readme-polyglot translate, check, translate, check">
  <title>readme-polyglot: translate, edit one section, check, translate again</title>
  <rect width="100%" height="100%" rx="10" fill="#0d1117"/>
  <circle cx="20" cy="18" r="6" fill="#ff5f56"/><circle cx="40" cy="18" r="6" fill="#ffbd2e"/><circle cx="60" cy="18" r="6" fill="#27c93f"/>
  <g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace" font-size="${font}" xml:space="preserve" style="white-space:pre">
${body}
  <text x="${padX}" y="${height - 14}" fill="#7d8590" font-size="11">${esc(caption)}</text>
  </g>
</svg>
`;
fs.mkdirSync(path.join(root, "docs"), { recursive: true });
fs.writeFileSync(path.join(root, "docs", "demo.svg"), svg, "utf8");
fs.writeFileSync(path.join(root, "docs", "demo.txt"), `${lines.map((l) => l.text).join("\n")}\n`, "utf8");
console.log(lines.map((l) => l.text).join("\n"));
console.log(`\nrequests: first run ${requestsFirst}, after the edit ${requestsSecond}`);
console.log(`wrote docs/demo.svg (${width}x${height}) and docs/demo.txt`);
fs.rmSync(work, { recursive: true, force: true });
