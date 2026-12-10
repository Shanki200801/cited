import { createHash } from "node:crypto";
import type pg from "pg";
import type { Embedder } from "../../src/embed/types";
import { enqueueFile } from "../../src/ingest/pipeline";
import type { Parser } from "../../src/ingest/parserClient";
import { drainJobs } from "../../src/ingest/worker";
import { testConfig } from "./app";

/** Parser fake: bytes are markdown; "BAD" fails. Pages split on a line containing only "---page---". */
export const fakeParser: Parser = {
  async parse(bytes, filename) {
    const text = bytes.toString("utf8");
    if (text === "BAD") throw new (await import("../../src/ingest/parserClient")).ParseError("no extractable text (is it a scanned document?)");
    const pages = text.split("\n---page---\n").map((markdown, i) => ({ page: i + 1, markdown }));
    return { title: filename, mime: "text/markdown", pages, warnings: [] };
  },
};

export async function createUser(db: pg.Pool, email: string): Promise<{ userId: string; sourceId: string }> {
  const u = await db.query("INSERT INTO users(email,password_hash) VALUES ($1,'h') RETURNING id", [email]);
  const s = await db.query("INSERT INTO sources(user_id,kind,name) VALUES ($1,'upload','Uploads') RETURNING id", [u.rows[0].id]);
  return { userId: u.rows[0].id, sourceId: s.rows[0].id };
}

export async function ingest(db: pg.Pool, embedder: Embedder, user: { userId: string; sourceId: string }, name: string, content: string) {
  const bytes = Buffer.from(content);
  const r = await enqueueFile({ db }, user.userId, {
    sourceId: user.sourceId, externalKey: name, title: name, bytes, contentHash: createHash("sha256").update(bytes).digest("hex"),
  });
  await drainJobs({ db, parser: fakeParser, embedder, config: testConfig() });
  return r;
}
