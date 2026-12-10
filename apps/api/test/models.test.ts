import type pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeEmbedder } from "../src/embed/fake";
import type { OllamaAdmin } from "../src/models/ollamaAdmin";
import { readByoKey, resolveChatModel } from "../src/models/registry";
import { complete } from "../src/models/types";
import { defaultSettings } from "../src/settings/service";
import { makeApp, signedIn, testConfig } from "./helpers/app";
import { freshDb } from "./helpers/db";
import { startMockLlm } from "./helpers/mockLlm";
import { fakeParser } from "./helpers/seed";

let db: pg.Pool;
let llm: Awaited<ReturnType<typeof startMockLlm>>;
const pulled: string[] = [];
const ollama: OllamaAdmin = {
  list: async () => [{ name: "qwen2.5:1.5b-instruct", size: 1, modifiedAt: "" }],
  pull: async (name, onProgress) => { pulled.push(name); onProgress({ status: "success" }); },
  remove: async () => {},
};

beforeAll(async () => {
  db = await freshDb();
  llm = await startMockLlm(() => "Hello from the mock model.");
  process.env.GROQ_BASE_URL = llm.url;
});
afterAll(async () => { await db.end(); await llm.close(); delete process.env.GROQ_BASE_URL; });

describe("providers", () => {
  const config = testConfig({ GROQ_API_KEY: "test-key" });
  it("streams tokens from an OpenAI-compatible endpoint", async () => {
    const m = resolveChatModel("groq:openai/gpt-oss-120b", defaultSettings(config), config);
    expect(await complete(m, [{ role: "user", content: "hi" }])).toBe("Hello from the mock model.");
    expect(llm.calls.at(-1)!.model).toBe("openai/gpt-oss-120b");
  });

  it("falls back to another allowed Groq model when the chosen one is rate-limited", async () => {
    llm.failModels.add("openai/gpt-oss-120b");
    try {
      const m = resolveChatModel("groq:openai/gpt-oss-120b", defaultSettings(config), config);
      expect(await complete(m, [{ role: "user", content: "hi" }])).toBe("Hello from the mock model.");
      expect(llm.calls.at(-1)!.model).toBe("openai/gpt-oss-20b");
    } finally { llm.failModels.clear(); }
  }, 20_000);

  it("rejects models outside the admin allow-list", () => {
    expect(() => resolveChatModel("groq:some-huge-model", defaultSettings(config), config)).toThrow(/not enabled/);
  });

  it("browser models are not resolvable server-side", () => {
    expect(() => resolveChatModel("browser:Qwen2.5-1.5B-Instruct-q4f16_1-MLC", defaultSettings(config), config)).toThrow();
  });

  it("BYO key requires https base URL", () => {
    expect(readByoKey(JSON.stringify({ baseUrl: "http://169.254.169.254", apiKey: "k" }))).toBeNull();
    expect(readByoKey(JSON.stringify({ baseUrl: "https://api.openai.com/v1", apiKey: "k" }))).toMatchObject({ apiKey: "k" });
    expect(readByoKey("not json")).toBeNull();
  });
});

describe("model & admin routes", () => {
  const app = () => makeApp(db, { parser: fakeParser, embedder: createFakeEmbedder(), ollama, config: testConfig({ GROQ_API_KEY: "k" }) });

  it("lists models with availability and privacy notes", async () => {
    const u = await signedIn(app(), "m1@x.io");
    const r = await u.get("/api/models");
    expect(r.body.default).toBe("groq:openai/gpt-oss-120b");
    const byRef = Object.fromEntries(r.body.models.map((m: { ref: string }) => [m.ref, m]));
    expect(byRef["ollama:qwen2.5:1.5b-instruct"].available).toBe(true);
    expect(byRef["ollama:qwen2.5:3b-instruct"].available).toBe(false);
    expect(byRef["browser:Qwen2.5-1.5B-Instruct-q4f16_1-MLC"].privacy).toMatch(/browser/);
  });

  it("non-admin gets 403 on admin routes", async () => {
    const u = await signedIn(app(), "m2@x.io");
    expect((await u.get("/api/admin/settings")).status).toBe(403);
    expect((await u.post("/api/admin/ollama/pull").send({ name: "llama3.2:1b" })).status).toBe(403);
  });

  it("admin can update settings (validated) and pull only allow-listed models", async () => {
    const a = await signedIn(app(), "admin@test.io");
    const put = await a.put("/api/admin/settings").send({ topK: 6, providersEnabled: { groq: true, ollama: true, openaiCompatible: false, browser: true } });
    expect(put.status).toBe(200);
    expect(put.body.topK).toBe(6);
    expect((await a.put("/api/admin/settings").send({ topK: 500 })).status).toBe(400);
    const models = (await a.get("/api/models")).body.models.map((m: { ref: string }) => m.ref);
    expect(models).not.toContain("openai-compatible:custom");
    expect((await a.post("/api/admin/ollama/pull").send({ name: "llama3.1:70b" })).status).toBe(403);
    const ok = await a.post("/api/admin/ollama/pull").send({ name: "llama3.2:1b" });
    expect(ok.status).toBe(200);
    expect(ok.text).toContain("event: done");
    expect(pulled).toEqual(["llama3.2:1b"]);
  });

  it("anonymous → 401", async () => {
    expect((await request(app()).get("/api/models")).status).toBe(401);
  });
});
