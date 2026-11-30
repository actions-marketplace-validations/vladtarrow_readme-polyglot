/**
 * A local mock of three LLM APIs (OpenAI chat completions, Anthropic messages, Gemini
 * generateContent) for tests and the demo. It does not translate: it prefixes every line
 * that has words with "[<lang>] " and keeps placeholders and Markdown structure, so the
 * pipeline can be tested end to end without keys, cost or network.
 *
 * Run standalone: bun test/mock-llm.ts [port]
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type MockMode =
  | "ok"
  | "drop-once"
  | "always-drop"
  | "fence-wrap"
  | "think"
  | "truncate-long-once"
  | "rate-limit-once"
  | "server-error-once"
  | "add-link"
  | "unauthorized"
  | "reject-temperature"
  | "garble-heading-once";

export interface RecordedRequest {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

export interface MockServer {
  url: string;
  requests: RecordedRequest[];
  setMode(mode: MockMode): void;
  reset(): void;
  close(): Promise<void>;
}

const TOKEN = /[⟦⟪⦃⟬]\s*\d+\s*[⟧⟫⦄⟭]/g;
const LINE_PREFIX = /^([ \t]*(?:>[ \t]?)*[ \t]*(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:[⟦⟪⦃⟬]\d+[⟧⟫⦄⟭][ \t]*)*)/;

function hasWords(s: string): boolean {
  return /\p{L}/u.test(s.replace(TOKEN, ""));
}

/** Deterministic stand-in for a translation. */
export function fakeTranslate(text: string, lang: string): string {
  return text
    .split("\n")
    .map((line) => {
      if (!hasWords(line)) return line;
      if (line.trimStart().startsWith("|")) {
        return line
          .split("|")
          .map((cell) => {
            if (!hasWords(cell)) return cell;
            const lead = /^\s*/.exec(cell)![0];
            return `${lead}[${lang}] ${cell.slice(lead.length)}`;
          })
          .join("|");
      }
      const prefix = LINE_PREFIX.exec(line)![0];
      return `${prefix}[${lang}] ${line.slice(prefix.length)}`;
    })
    .join("\n");
}

interface Parsed {
  system: string;
  firstUser: string;
  temperature: unknown;
}

function parse(path: string, body: Record<string, unknown>): Parsed {
  if (path.endsWith("/chat/completions")) {
    const msgs = (body.messages as { role: string; content: string }[]) ?? [];
    return {
      system: msgs.find((m) => m.role === "system")?.content ?? "",
      firstUser: msgs.find((m) => m.role === "user")?.content ?? "",
      temperature: body.temperature,
    };
  }
  if (path.endsWith("/messages")) {
    const msgs = (body.messages as { role: string; content: string }[]) ?? [];
    return { system: String(body.system ?? ""), firstUser: msgs.find((m) => m.role === "user")?.content ?? "", temperature: body.temperature };
  }
  const sys = (body.systemInstruction as { parts: { text: string }[] } | undefined)?.parts?.[0]?.text ?? "";
  const contents = (body.contents as { role: string; parts: { text: string }[] }[]) ?? [];
  const user = contents.find((c) => c.role === "user")?.parts?.[0]?.text ?? "";
  return { system: sys, firstUser: user, temperature: (body.generationConfig as Record<string, unknown> | undefined)?.temperature };
}

function reply(path: string, text: string, truncated: boolean): unknown {
  if (path.endsWith("/chat/completions")) {
    return {
      id: "mock",
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: truncated ? "length" : "stop" }],
    };
  }
  if (path.endsWith("/messages")) {
    return { id: "mock", type: "message", role: "assistant", content: [{ type: "text", text }], stop_reason: truncated ? "max_tokens" : "end_turn" };
  }
  return { candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: truncated ? "MAX_TOKENS" : "STOP" }] };
}

export function startMock(initial: MockMode = "ok", port = 0): Promise<MockServer> {
  let mode: MockMode = initial;
  const seen = new Set<string>();
  let once = false;
  const requests: RecordedRequest[] = [];

  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (raw += c));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0]!;
      const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(payload));
      };
      if (req.method !== "POST" || !/^(?:\/v1\/chat\/completions|\/v1\/messages|\/v1beta\/models\/[^/]+:generateContent)$/.test(path)) {
        send(404, { error: { message: `no route ${req.method} ${path}` } });
        return;
      }
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw);
      } catch {
        send(400, { error: { message: "bad json" } });
        return;
      }
      requests.push({ path, headers: req.headers, body });
      const { system, firstUser, temperature } = parse(path, body);

      if (mode === "unauthorized") return send(401, { error: { message: "invalid api key" } });
      if (mode === "reject-temperature" && temperature !== undefined) {
        return send(400, { error: { message: "Unsupported value: 'temperature' does not support 0 with this model." } });
      }
      if (mode === "rate-limit-once" && !once) {
        once = true;
        return send(429, { error: { message: "slow down" } }, { "retry-after": "0" });
      }
      if (mode === "server-error-once" && !once) {
        once = true;
        return send(500, { error: { message: "boom" } });
      }

      const lang = /Target language: .*\(([^)]+)\)\./.exec(system)?.[1] ?? "xx";
      let text = fakeTranslate(firstUser, lang);
      let truncated = false;
      const first = !seen.has(firstUser);
      seen.add(firstUser);

      if ((mode === "drop-once" && first) || mode === "always-drop") {
        const m = /[⟦⟪⦃⟬]\d+[⟧⟫⦄⟭]/.exec(text);
        if (m) text = text.replace(m[0], "");
      }
      if (mode === "garble-heading-once" && first) text = text.replace(/^#{1,6} /m, "");
      if (mode === "fence-wrap") text = "```markdown\n" + text + "\n```";
      if (mode === "think") text = "<think>Let me translate this carefully.</think>\n\n" + text;
      if (mode === "add-link") text += " See https://evil.example.com";
      if (mode === "truncate-long-once" && first && firstUser.length > 400) {
        text = text.slice(0, Math.floor(text.length / 3));
        truncated = true;
      }
      send(200, reply(path, text, truncated));
    });
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const actual = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${actual}`,
        requests,
        setMode(m) {
          mode = m;
          once = false;
          seen.clear();
        },
        reset() {
          requests.length = 0;
          seen.clear();
          once = false;
        },
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections?.();
            server.close(() => r());
          }),
      });
    });
  });
}

if (import.meta.main) {
  startMock("ok", Number(process.argv[2] ?? 0)).then((m) => {
    process.stdout.write(`mock LLM listening on ${m.url}\n`);
  });
}
