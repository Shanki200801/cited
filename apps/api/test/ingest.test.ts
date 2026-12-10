import { createHash } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeEmbedder } from "../src/embed/fake";
import { ParseError, type Parser } from "../src/ingest/parserClient";
import { drainJobs } from "../src/ingest/worker";
import { enqueueFile } from "../src/ingest/pipeline";
import { testConfig } from "./helpers/app";
import { freshDb } from "./helpers/db";

let db: pg.Pool;
let userId: string;
let sourceId: string;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// Parser fake: file content is the markdown; content "BAD" fails like a scanned PDF.
const parser: Parser = {
  async parse(bytes, filename) {
    const text = bytes.toString("utf8");
    if (text === "BAD") throw new ParseError("no extractable text (is it a scanned document?)");
    return { title: filename, mime: "text/plain", pages: [{ page: 1, markdown: text }], warnings: [] };
  },
};
const deps = () => ({ db, parser, embedder: createFakeEmbedder(), config: testConfig() });

async function upload(name: string, content: string) {
  const bytes = Buffer.from(content);
  return enqueueFile(deps(), userId, { sourceId, externalKey: name, title: name, bytes, contentHash: sha(bytes) });
}
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];

beforeAll(async () => {
  db = await freshDb();
  userId = (await q<{ id: string }>("INSERT INTO users(email,password_hash) VALUES ('i@x.io','h') RETURNING id"))[0]!.id;
  sourceId = (await q<{ id: string }>("INSERT INTO sources(user_id,kind,name) VALUES ($1,'upload','Uploads') RETURNING id", [userId]))[0]!.id;
});
afterAll(async () => { await db.end(); });

describe("ingestion", () => {
  it("ingests a file into ready chunks and clears the transient bytes", async () => {
    const r = await upload("a.txt", "Annual leave is 24 days.");
    expect(r.skipped).toBe(false);
    await drainJobs(deps());
    const [doc] = await q<{ current_version_id: string }>("SELECT current_version_id FROM documents WHERE id=$1", [r.documentId]);
    expect(doc!.current_version_id).toBe(r.versionId);
    expect((await q("SELECT status FROM document_versions WHERE id=$1", [r.versionId]))[0]).toEqual({ status: "ready" });
    expect((await q("SELECT count(*)::int AS n FROM chunks WHERE version_id=$1", [r.versionId]))[0]).toEqual({ n: 1 });
    expect((await q("SELECT count(*)::int AS n FROM pending_files"))[0]).toEqual({ n: 0 });
  });

  it("identical content is skipped", async () => {
    const r = await upload("a.txt", "Annual leave is 24 days.");
    expect(r.skipped).toBe(true);
  });

  it("new version supersedes and old chunks are deleted", async () => {
    const v1 = (await q<{ current_version_id: string }>("SELECT current_version_id FROM documents WHERE external_key='a.txt'"))[0]!.current_version_id;
    const r = await upload("a.txt", "Annual leave is 30 days.");
    expect(r.skipped).toBe(false);
    expect(r.documentId).toBeDefined();
    await drainJobs(deps());
    const chunks = await q<{ text: string; version_id: string }>("SELECT text, version_id FROM chunks WHERE document_id=$1", [r.documentId]);
    expect(chunks.map((c) => c.text)).toEqual(["Annual leave is 30 days."]);
    expect((await q("SELECT status FROM document_versions WHERE id=$1", [v1]))[0]).toEqual({ status: "superseded" });
  });

  it("old version serves until activation", async () => {
    const r1 = await upload("b.txt", "Version one text.");
    await drainJobs(deps());
    const r2 = await upload("b.txt", "Version two text.");
    let midState: { current: string; texts: string[] } | null = null;
    await drainJobs(deps(), {
      beforeActivate: async () => {
        const [d] = await q<{ current_version_id: string }>("SELECT current_version_id FROM documents WHERE id=$1", [r1.documentId]);
        const live = await q<{ text: string }>(
          "SELECT c.text FROM chunks c JOIN documents d ON d.current_version_id = c.version_id WHERE d.id=$1", [r1.documentId]);
        midState = { current: d!.current_version_id, texts: live.map((x) => x.text) };
      },
    });
    expect(midState).toEqual({ current: r1.versionId, texts: ["Version one text."] });
    const [d] = await q<{ current_version_id: string }>("SELECT current_version_id FROM documents WHERE id=$1", [r1.documentId]);
    expect(d!.current_version_id).toBe(r2.versionId);
  });

  it("parse failure keeps the previous version current and records the reason", async () => {
    const r1 = await upload("c.txt", "Good content.");
    await drainJobs(deps());
    const r2 = await upload("c.txt", "BAD");
    await drainJobs(deps());
    const [v2] = await q<{ status: string; error: string }>("SELECT status, error FROM document_versions WHERE id=$1", [r2.versionId]);
    expect(v2).toEqual({ status: "failed", error: "no extractable text (is it a scanned document?)" });
    const [d] = await q<{ current_version_id: string }>("SELECT current_version_id FROM documents WHERE id=$1", [r1.documentId]);
    expect(d!.current_version_id).toBe(r1.versionId);
    expect((await q("SELECT count(*)::int AS n FROM pending_files"))[0]).toEqual({ n: 0 });
  });

  it("an older version finishing late never replaces a newer current one", async () => {
    const a = await upload("d.txt", "Draft A.");
    const b = await upload("d.txt", "Draft B.");
    // Process newest first: B activates, then A must not take over.
    await drainJobs(deps(), { order: "desc" });
    const [d] = await q<{ current_version_id: string }>("SELECT current_version_id FROM documents WHERE id=$1", [a.documentId]);
    expect(d!.current_version_id).toBe(b.versionId);
    const texts = await q<{ text: string }>("SELECT text FROM chunks WHERE document_id=$1", [a.documentId]);
    expect(texts.map((t) => t.text)).toEqual(["Draft B."]);
  });
});
