import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseOverview } from "../src/documents/overview";
import { createFakeEmbedder } from "../src/embed/fake";
import { drainJobs } from "../src/ingest/worker";
import { makeApp, signedIn, testConfig } from "./helpers/app";
import { freshDb } from "./helpers/db";
import { startMockLlm } from "./helpers/mockLlm";
import { fakeParser } from "./helpers/seed";

let db: pg.Pool;
let llm: Awaited<ReturnType<typeof startMockLlm>>;
const embedder = createFakeEmbedder();
const config = testConfig({ GROQ_API_KEY: "k" });
const REPLY = "SUMMARY: A leave policy for staff.\nKEY POINTS:\n- Annual leave is 24 days [1]\n- Sick leave needs a note [1]\nQUESTIONS:\n- How many leave days do I get?\n- When do I need a doctor's note?";

beforeAll(async () => {
  db = await freshDb();
  llm = await startMockLlm(() => REPLY);
  process.env.GROQ_BASE_URL = llm.url;
});
afterAll(async () => { await db.end(); await llm.close(); delete process.env.GROQ_BASE_URL; });

describe("document overview", () => {
  it("parses the sectioned format", () => {
    expect(parseOverview(REPLY)).toEqual({
      summary: "A leave policy for staff.",
      keyPoints: ["Annual leave is 24 days [1]", "Sick leave needs a note [1]"],
      suggestedQuestions: ["How many leave days do I get?", "When do I need a doctor's note?"],
    });
  });

  it("generates once, then serves the cached overview; others get 404", async () => {
    const app = makeApp(db, { parser: fakeParser, embedder, config });
    const a = await signedIn(app, "ov@x.io");
    const up = await a.post("/api/sources/default/files").attach("files", Buffer.from("# Leave\n\nAnnual leave is 24 days."), "leave.md").field("paths", "leave.md");
    await drainJobs({ db, parser: fakeParser, embedder, config });
    const id = up.body.results[0].documentId;
    const first = await a.post(`/api/documents/${id}/overview`).send({});
    expect(first.status).toBe(200);
    expect(first.body.citations.map((c: { n: number }) => c.n)).toEqual([1]);
    const calls = llm.calls.length;
    const second = await a.post(`/api/documents/${id}/overview`).send({});
    expect(second.body.summary).toBe("A leave policy for staff.");
    expect(llm.calls.length).toBe(calls);
    const eve = await signedIn(app, "ov-eve@x.io");
    expect((await eve.post(`/api/documents/${id}/overview`).send({})).status).toBe(404);

    // Cached suggestions feed the empty chat screen, per user, without another model call.
    const sugg = await a.get("/api/documents/suggestions");
    expect(sugg.body).toEqual([
      { question: "How many leave days do I get?", documentId: id, title: "leave.md" },
      { question: "When do I need a doctor's note?", documentId: id, title: "leave.md" },
    ]);
    expect(llm.calls.length).toBe(calls);
    expect((await eve.get("/api/documents/suggestions")).body).toEqual([]);
  });
});
