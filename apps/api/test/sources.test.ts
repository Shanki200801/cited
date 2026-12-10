import { createHash } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REDACTED_TEXT } from "@app/shared";
import { createFakeEmbedder } from "../src/embed/fake";
import { ParseError, type Parser } from "../src/ingest/parserClient";
import { drainJobs } from "../src/ingest/worker";
import { makeApp, signedIn, testConfig } from "./helpers/app";
import { freshDb } from "./helpers/db";

const parser: Parser = {
  async parse(bytes, filename) {
    const text = bytes.toString("utf8");
    if (text === "BAD") throw new ParseError("no extractable text (is it a scanned document?)");
    return { title: filename, mime: "text/plain", pages: [{ page: 1, markdown: text }], warnings: [] };
  },
};
let db: pg.Pool;
let app: ReturnType<typeof makeApp>;
const embedder = createFakeEmbedder();
const drain = () => drainJobs({ db, parser, embedder, config: testConfig() });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

beforeAll(async () => {
  db = await freshDb();
  app = makeApp(db, { parser, embedder });
});
afterAll(async () => { await db.end(); });

type Agent = Awaited<ReturnType<typeof signedIn>>;
async function newSource(agent: Agent, kind = "folder", name = "Docs") {
  const r = await agent.post("/api/sources").send({ kind, name });
  expect(r.status).toBe(201);
  return r.body.id as string;
}
function sendFiles(agent: Agent, sourceId: string, files: [string, string][]) {
  let req = agent.post(`/api/sources/${sourceId}/files`);
  for (const [path, content] of files) req = req.attach("files", Buffer.from(content), path.split("/").pop()!).field("paths", path);
  return req;
}

describe("sources & uploads", () => {
  let alice: Agent;
  beforeAll(async () => { alice = await signedIn(app, "alice@x.io"); });

  it("upload queues and ingests", async () => {
    const src = await newSource(alice);
    const r = await sendFiles(alice, src, [["policies/leave.md", "Annual leave is 24 days."]]);
    expect(r.status).toBe(200);
    expect(r.body.results).toEqual([expect.objectContaining({ path: "policies/leave.md", status: "queued" })]);
    await drain();
    const docs = await alice.get("/api/documents");
    const doc = docs.body.find((d: { externalKey: string }) => d.externalKey === "policies/leave.md");
    expect(doc.current.status).toBe("ready");
    expect(doc.title).toBe("leave.md");
  });

  it("same name different source → two documents", async () => {
    const s1 = await newSource(alice, "folder", "A");
    const s2 = await newSource(alice, "folder", "B");
    const a = await sendFiles(alice, s1, [["report.md", "Alpha."]]);
    const b = await sendFiles(alice, s2, [["report.md", "Alpha."]]);
    expect(a.body.results[0].documentId).not.toBe(b.body.results[0].documentId);
  });

  it("same path same source → new version of the same document", async () => {
    const s = await newSource(alice);
    const a = await sendFiles(alice, s, [["x/plan.md", "Plan v1."]]);
    await drain();
    const b = await sendFiles(alice, s, [["x/plan.md", "Plan v2."]]);
    expect(b.body.results[0].documentId).toBe(a.body.results[0].documentId);
    await drain();
    const d = await alice.get(`/api/documents/${a.body.results[0].documentId}`);
    expect(d.body.versions.map((v: { status: string }) => v.status)).toEqual(["ready", "superseded"]);
    const unchanged = await sendFiles(alice, s, [["x/plan.md", "Plan v2."]]);
    expect(unchanged.body.results[0].status).toBe("unchanged");
  });

  it("bad file does not fail the batch; unsupported types are rejected individually", async () => {
    const s = await newSource(alice);
    const r = await sendFiles(alice, s, [["good.md", "Fine text."], ["scan.pdf", "BAD"], ["tool.exe", "MZ..."]]);
    expect(r.body.results.map((x: { status: string }) => x.status)).toEqual(["queued", "queued", "rejected"]);
    await drain();
    const docs = (await alice.get("/api/documents")).body as { externalKey: string; latest: { status: string; error: string } }[];
    expect(docs.find((d) => d.externalKey === "good.md")!.latest.status).toBe("ready");
    expect(docs.find((d) => d.externalKey === "scan.pdf")!.latest).toMatchObject({ status: "failed", error: expect.stringContaining("scanned") });
  });

  it("path traversal in relative paths is neutralised", async () => {
    const s = await newSource(alice);
    const r = await sendFiles(alice, s, [["../../etc/passwd.txt", "x y z"]]);
    expect(r.body.results[0].path).toBe("etc/passwd.txt");
  });

  it("oversize file → 413", async () => {
    const small = makeApp(db, { parser, embedder, config: testConfig({ MAX_FILE_MB: "0.001" }) });
    const bob = await signedIn(small, "bob-size@x.io");
    const s = (await bob.post("/api/sources").send({ kind: "upload", name: "U" })).body.id;
    const r = await bob.post(`/api/sources/${s}/files`).attach("files", Buffer.alloc(5000, 97), "big.txt").field("paths", "big.txt");
    expect(r.status).toBe(413);
  });

  it("sync-plan classifies new / changed / unchanged / missing", async () => {
    const s = await newSource(alice);
    await sendFiles(alice, s, [["keep.md", "Keep."], ["edit.md", "Old."], ["gone.md", "Bye."]]);
    await drain();
    const plan = await alice.post(`/api/sources/${s}/sync-plan`).send({
      files: [
        { path: "keep.md", sha256: sha("Keep."), size: 5 },
        { path: "edit.md", sha256: sha("New!"), size: 4 },
        { path: "fresh.md", sha256: sha("Hi"), size: 2 },
      ],
    });
    expect(plan.status).toBe(200);
    expect(plan.body).toMatchObject({ new: ["fresh.md"], changed: ["edit.md"], unchanged: ["keep.md"] });
    expect(plan.body.missing.map((m: { path: string }) => m.path)).toEqual(["gone.md"]);
  });

  it("delete removes chunks and redacts answers that cited the document", async () => {
    const s = await newSource(alice);
    const up = await sendFiles(alice, s, [["secret.md", "The launch code is 1234."]]);
    await drain();
    const docId = up.body.results[0].documentId;
    const me = (await alice.get("/api/auth/me")).body.id;
    const chat = await db.query("INSERT INTO chats(user_id) VALUES ($1) RETURNING id", [me]);
    const msg = await db.query(
      "INSERT INTO messages(chat_id,user_id,role,content,citations,cited_document_ids) VALUES ($1,$2,'assistant','It is 1234 [1].','[{\"n\":1}]',ARRAY[$3]::uuid[]) RETURNING id",
      [chat.rows[0].id, me, docId],
    );
    expect((await alice.delete(`/api/documents/${docId}`)).status).toBe(200);
    expect((await db.query("SELECT count(*)::int n FROM chunks WHERE document_id=$1", [docId])).rows[0].n).toBe(0);
    const m = await db.query("SELECT content, citations, redacted FROM messages WHERE id=$1", [msg.rows[0].id]);
    expect(m.rows[0]).toEqual({ content: REDACTED_TEXT, citations: [], redacted: true });
    expect((await alice.get(`/api/documents/${docId}`)).status).toBe(404);
  });

  it("deleting a source removes its documents", async () => {
    const s = await newSource(alice, "folder", "Temp");
    await sendFiles(alice, s, [["t1.md", "One."], ["t2.md", "Two."]]);
    await drain();
    expect((await alice.delete(`/api/sources/${s}`)).status).toBe(200);
    const docs = (await alice.get("/api/documents")).body as { source: { id: string } }[];
    expect(docs.filter((d) => d.source.id === s)).toEqual([]);
  });
});

describe("isolation", () => {
  it("another user can see, change or delete nothing of alice's", async () => {
    const alice = await signedIn(app, "alice2@x.io");
    const eve = await signedIn(app, "eve@x.io");
    const s = await newSource(alice);
    const up = await sendFiles(alice, s, [["private.md", "Alice salary is 100."]]);
    await drain();
    const docId = up.body.results[0].documentId;
    expect((await eve.get("/api/documents")).body).toEqual([]);
    expect((await eve.get("/api/sources")).body).toEqual([]);
    expect((await eve.get(`/api/documents/${docId}`)).status).toBe(404);
    expect((await eve.delete(`/api/documents/${docId}`)).status).toBe(404);
    expect((await eve.post("/api/documents/delete").send({ ids: [docId] })).body).toEqual({ deleted: 0 });
    expect((await sendFiles(eve, s, [["x.md", "hijack"]])).status).toBe(404);
    expect((await eve.post(`/api/sources/${s}/sync-plan`).send({ files: [] })).status).toBe(404);
    expect((await eve.delete(`/api/sources/${s}`)).status).toBe(404);
    expect((await alice.get(`/api/documents/${docId}`)).status).toBe(200);
  });

  it("anonymous requests are rejected", async () => {
    const r = await (await import("supertest")).default(app).get("/api/documents");
    expect(r.status).toBe(401);
  });
});
