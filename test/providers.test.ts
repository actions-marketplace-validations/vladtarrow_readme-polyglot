import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createProvider, ProviderError } from "../src/providers.ts";
import { config } from "./helpers.ts";
import { type MockServer, startMock } from "./mock-llm.ts";

let mock: MockServer;
beforeAll(async () => {
  mock = await startMock();
});
afterAll(async () => {
  await mock.close();
});

const req = { system: "Target language: German (de).", messages: [{ role: "user" as const, content: "## Hello ⟦0⟧" }] };

describe("providers against the mock server", () => {
  test("OpenAI-compatible: request shape and answer", async () => {
    mock.setMode("ok");
    mock.reset();
    const p = createProvider(config({ baseUrl: `${mock.url}/v1`, model: "gpt-mock" }), { OPENAI_API_KEY: "sk-test" });
    const res = await p.chat(req);
    expect(res).toEqual({ text: "## [de] Hello ⟦0⟧", truncated: false });
    const r = mock.requests[0]!;
    expect(r.path).toBe("/v1/chat/completions");
    expect(r.headers.authorization).toBe("Bearer sk-test");
    expect(r.body).toEqual({
      model: "gpt-mock",
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: "## Hello ⟦0⟧" },
      ],
      temperature: 0,
    });
  });

  test("a local OpenAI-compatible server needs no key", async () => {
    mock.reset();
    const p = createProvider(config({ baseUrl: `${mock.url}/v1`, model: "qwen" }), {});
    await p.chat(req);
    expect(mock.requests[0]!.headers.authorization).toBeUndefined();
  });

  test("the official OpenAI endpoint requires a key", () => {
    expect(() => createProvider(config({ model: "x" }), {})).toThrow("OPENAI_API_KEY is not set");
    expect(() => createProvider(config({ model: "x", apiKeyEnv: "MY_KEY" }), {})).toThrow("MY_KEY is not set");
  });

  test("a model is required", () => {
    expect(() => createProvider(config({ model: undefined, baseUrl: `${mock.url}/v1` }), {})).toThrow("No model set");
  });

  test("Anthropic: request shape and answer", async () => {
    mock.reset();
    const p = createProvider(config({ provider: "anthropic", baseUrl: mock.url, model: "claude-mock" }), { ANTHROPIC_API_KEY: "ak-test" });
    const res = await p.chat(req);
    expect(res.text).toBe("## [de] Hello ⟦0⟧");
    const r = mock.requests[0]!;
    expect(r.path).toBe("/v1/messages");
    expect(r.headers["x-api-key"]).toBe("ak-test");
    expect(r.headers["anthropic-version"]).toBe("2023-06-01");
    expect(r.body).toEqual({
      model: "claude-mock",
      max_tokens: 4096,
      system: req.system,
      messages: req.messages,
      temperature: 0,
    });
  });

  test("Gemini: request shape and answer", async () => {
    mock.reset();
    const p = createProvider(config({ provider: "gemini", baseUrl: mock.url, model: "models/gemini-mock" }), { GEMINI_API_KEY: "gk-test" });
    const res = await p.chat(req);
    expect(res.text).toBe("## [de] Hello ⟦0⟧");
    const r = mock.requests[0]!;
    expect(r.path).toBe("/v1beta/models/gemini-mock:generateContent");
    expect(r.headers["x-goog-api-key"]).toBe("gk-test");
    expect(r.body).toEqual({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: "user", parts: [{ text: "## Hello ⟦0⟧" }] }],
      generationConfig: { temperature: 0 },
    });
  });

  test("429 and 500 are retried", async () => {
    for (const mode of ["rate-limit-once", "server-error-once"] as const) {
      mock.setMode(mode);
      mock.reset();
      const logs: string[] = [];
      const p = createProvider(config({ baseUrl: `${mock.url}/v1` }), {}, (m) => logs.push(m));
      const res = await p.chat(req);
      expect(res.text).toBe("## [de] Hello ⟦0⟧");
      expect(mock.requests.length).toBe(2);
      expect(logs[0]).toMatch(/HTTP (429|500)/);
    }
  });

  test("401 is a fatal error that is not retried", async () => {
    mock.setMode("unauthorized");
    mock.reset();
    const p = createProvider(config({ baseUrl: `${mock.url}/v1` }), {});
    const err = await p.chat(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).status).toBe(401);
    expect((err as ProviderError).fatal).toBe(true);
    expect((err as Error).message).toContain("invalid api key");
    expect(mock.requests.length).toBe(1);
  });

  test("a model that rejects temperature gets the request again without it", async () => {
    mock.setMode("reject-temperature");
    mock.reset();
    const p = createProvider(config({ baseUrl: `${mock.url}/v1` }), {});
    await p.chat(req);
    await p.chat(req);
    expect(mock.requests.map((r) => "temperature" in r.body)).toEqual([true, false, false]);
  });

  test("a base URL without /v1 gets a hint on 404", async () => {
    mock.setMode("ok");
    const p = createProvider(config({ baseUrl: mock.url }), {});
    await expect(p.chat(req)).rejects.toThrow("base URL ending in /v1");
  });

  test("an unreachable server is reported after retries", async () => {
    const p = createProvider(config({ baseUrl: "http://127.0.0.1:9/v1", retryBaseMs: 1 }), {});
    await expect(p.chat(req)).rejects.toThrow("request to 127.0.0.1:9 failed");
  });
});
