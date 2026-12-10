import type pg from "pg";
import type { Config } from "../config";
import { withTx } from "../db/pool";
import type { Embedder } from "../embed/types";
import { insertChunks } from "../repo/chunks";
import { chunkDocument } from "./chunker";
import { enqueueJob } from "./jobs";
import { ParseError, type Parser } from "./parserClient";

export type IngestDeps = { db: pg.Pool; parser: Parser; embedder: Embedder; config: Config };
export type ProcessHooks = { beforeActivate?: () => Promise<void> };

export type FileInput = {
  sourceId: string;
  externalKey: string;
  title: string;
  mime?: string;
  bytes: Buffer;
  contentHash: string;
};

export type EnqueueResult = { documentId: string; versionId: string; skipped: boolean };

/**
 * Registers a new version of (source, externalKey) for the user and queues it.
 * Skips when the content hash equals the current version or a version already in flight.
 */
export async function enqueueFile(deps: Pick<IngestDeps, "db">, userId: string, f: FileInput): Promise<EnqueueResult> {
  return withTx(deps.db, async (c) => {
    const doc = await c.query(
      `INSERT INTO documents(user_id, source_id, external_key, title, mime) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, source_id, external_key) DO UPDATE SET updated_at = now()
       RETURNING id, current_version_id`,
      [userId, f.sourceId, f.externalKey, f.title, f.mime ?? ""],
    );
    const documentId: string = doc.rows[0].id;
    await c.query("SELECT 1 FROM documents WHERE id=$1 FOR UPDATE", [documentId]);
    const same = await c.query(
      `SELECT v.id FROM document_versions v JOIN documents d ON d.id = v.document_id
       WHERE v.document_id=$1 AND v.content_hash=$2
         AND (v.id = d.current_version_id OR v.status IN ('queued','parsing','embedding'))
       LIMIT 1`,
      [documentId, f.contentHash],
    );
    if (same.rowCount) return { documentId, versionId: same.rows[0].id, skipped: true };
    const ver = await c.query(
      `INSERT INTO document_versions(document_id, user_id, version_no, content_hash)
       VALUES ($1,$2,(SELECT coalesce(max(version_no),0)+1 FROM document_versions WHERE document_id=$1),$3)
       RETURNING id`,
      [documentId, userId, f.contentHash],
    );
    const versionId: string = ver.rows[0].id;
    await c.query("UPDATE documents SET title=$2, mime=$3 WHERE id=$1", [documentId, f.title, f.mime ?? ""]);
    await c.query("INSERT INTO pending_files(version_id, filename, data) VALUES ($1,$2,$3)", [versionId, f.externalKey, f.bytes]);
    await enqueueJob(c, "ingest_version", { versionId });
    return { documentId, versionId, skipped: false };
  });
}

async function setStatus(db: pg.Pool, versionId: string, status: string, error: string | null = null) {
  await db.query("UPDATE document_versions SET status=$2, error=$3 WHERE id=$1", [versionId, status, error]);
}

/** Parse → chunk → embed → store → activate. Parse errors are terminal (recorded on the version). */
export async function processVersion(deps: IngestDeps, versionId: string, hooks: ProcessHooks = {}): Promise<void> {
  const { db } = deps;
  const v = await db.query(
    `SELECT v.id, v.document_id, v.user_id, v.status, d.title, p.filename, p.data
     FROM document_versions v JOIN documents d ON d.id = v.document_id
     LEFT JOIN pending_files p ON p.version_id = v.id WHERE v.id=$1`,
    [versionId],
  );
  const row = v.rows[0];
  if (!row || row.status === "ready" || row.status === "superseded" || row.status === "failed") return;
  if (!row.data) {
    await setStatus(db, versionId, "failed", "upload data missing; please re-upload");
    return;
  }
  try {
    await setStatus(db, versionId, "parsing");
    const parsed = await deps.parser.parse(row.data as Buffer, row.filename);
    const charCount = parsed.pages.reduce((s, p) => s + p.markdown.length, 0);
    const used = await db.query(
      `SELECT coalesce(sum(v.char_count),0)::bigint AS n FROM document_versions v JOIN documents d ON d.current_version_id = v.id
       WHERE d.user_id=$1 AND d.id <> $2`,
      [row.user_id, row.document_id],
    );
    if (Number(used.rows[0].n) + charCount > deps.config.MAX_TEXT_MB_PER_USER * 1_000_000) {
      throw new ParseError("storage limit reached: delete some documents first");
    }
    const chunks = chunkDocument({ title: parsed.title || row.title, pages: parsed.pages });
    if (chunks.length === 0) throw new ParseError("no extractable text");
    await db.query(
      "UPDATE document_versions SET status='embedding', page_count=$2, char_count=$3, warnings=$4 WHERE id=$1",
      [versionId, parsed.pages.at(-1)?.page ?? 0, charCount, JSON.stringify(parsed.warnings ?? [])],
    );
    const vectors = await deps.embedder.embedDocuments(chunks.map((c) => c.embedText));
    await db.query("DELETE FROM chunks WHERE version_id=$1", [versionId]); // idempotent on retry
    await insertChunks(db, { versionId, documentId: row.document_id, userId: row.user_id }, chunks, vectors);
    await hooks.beforeActivate?.();
    await activateVersion(db, versionId);
  } catch (e) {
    if (e instanceof ParseError) {
      await db.query("DELETE FROM chunks WHERE version_id=$1", [versionId]);
      await setStatus(db, versionId, "failed", e.message);
      await db.query("DELETE FROM pending_files WHERE version_id=$1", [versionId]);
      return;
    }
    throw e;
  }
}

/**
 * One transaction: the newest ready version becomes current, the previous one is
 * superseded and its chunks are deleted. An older version finishing late is discarded.
 */
export async function activateVersion(db: pg.Pool, versionId: string): Promise<void> {
  await withTx(db, async (c) => {
    const v = await c.query("SELECT document_id, version_no FROM document_versions WHERE id=$1", [versionId]);
    if (!v.rowCount) return;
    const { document_id: documentId, version_no: versionNo } = v.rows[0];
    const d = await c.query(
      `SELECT d.current_version_id, cv.version_no AS current_no FROM documents d
       LEFT JOIN document_versions cv ON cv.id = d.current_version_id WHERE d.id=$1 FOR UPDATE OF d`,
      [documentId],
    );
    const { current_version_id: prev, current_no: prevNo } = d.rows[0];
    await c.query("DELETE FROM pending_files WHERE version_id=$1", [versionId]);
    if (prev && prevNo > versionNo) {
      await c.query("DELETE FROM chunks WHERE version_id=$1", [versionId]);
      await c.query("UPDATE document_versions SET status='superseded' WHERE id=$1", [versionId]);
      return;
    }
    await c.query("UPDATE documents SET current_version_id=$2, updated_at=now() WHERE id=$1", [documentId, versionId]);
    await c.query("UPDATE document_versions SET status='ready' WHERE id=$1", [versionId]);
    if (prev && prev !== versionId) {
      await c.query("DELETE FROM chunks WHERE version_id=$1", [prev]);
      await c.query("UPDATE document_versions SET status='superseded' WHERE id=$1", [prev]);
    }
  });
}
