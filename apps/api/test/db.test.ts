import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate";
import { toVector } from "../src/db/pool";
import { freshDb } from "./helpers/db";

let pool: pg.Pool;
beforeAll(async () => { pool = await freshDb(); });
afterAll(async () => { await pool.end(); });

describe("schema", () => {
  it("migrate is idempotent", async () => {
    expect(await migrate(pool)).toEqual([]);
  });

  it("cascade: deleting a document removes versions and chunks", async () => {
    const u = await pool.query("INSERT INTO users(email,password_hash) VALUES ('a@x.io','h') RETURNING id");
    const userId = u.rows[0].id;
    const s = await pool.query("INSERT INTO sources(user_id,kind,name) VALUES ($1,'upload','Uploads') RETURNING id", [userId]);
    const d = await pool.query(
      "INSERT INTO documents(user_id,source_id,external_key,title) VALUES ($1,$2,'a.pdf','a') RETURNING id",
      [userId, s.rows[0].id],
    );
    const docId = d.rows[0].id;
    const v = await pool.query(
      "INSERT INTO document_versions(document_id,user_id,version_no,content_hash) VALUES ($1,$2,1,'h') RETURNING id",
      [docId, userId],
    );
    await pool.query(
      "INSERT INTO chunks(version_id,document_id,user_id,ord,text,page_from,page_to,tokens,embedding) VALUES ($1,$2,$3,0,'hello',1,1,1,$4)",
      [v.rows[0].id, docId, userId, toVector(Array(384).fill(0.1))],
    );
    await pool.query("DELETE FROM documents WHERE id = $1", [docId]);
    const left = await pool.query(
      "SELECT (SELECT count(*) FROM document_versions)::int AS v, (SELECT count(*) FROM chunks)::int AS c",
    );
    expect(left.rows[0]).toEqual({ v: 0, c: 0 });
  });
});
