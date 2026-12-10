import type pg from "pg";
import { REDACTED_TEXT, type DocumentDetail, type DocumentSummary, type VersionSummary } from "@app/shared";
import { withTx } from "../db/pool";
import { HttpError } from "../http";

type VRow = { id: string; version_no: number; status: VersionSummary["status"]; error: string | null; page_count: number | null; warnings: string[]; created_at: string };
const toVersion = (v: VRow | null): VersionSummary | null =>
  v && { id: v.id, versionNo: v.version_no, status: v.status, error: v.error, pageCount: v.page_count, warnings: v.warnings ?? [], createdAt: v.created_at };

const LIST_SQL = `
  SELECT d.id, d.title, d.external_key, d.mime, d.updated_at,
         s.id AS source_id, s.name AS source_name, s.kind AS source_kind,
         row_to_json(cv) AS current, row_to_json(lv) AS latest,
         (SELECT count(*)::int FROM document_versions WHERE document_id = d.id) AS version_count
  FROM documents d
  JOIN sources s ON s.id = d.source_id
  LEFT JOIN document_versions cv ON cv.id = d.current_version_id
  JOIN LATERAL (SELECT * FROM document_versions WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) lv ON true
  WHERE d.user_id = $1`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toSummary = (r: any): DocumentSummary => ({
  id: r.id, title: r.title, externalKey: r.external_key, mime: r.mime,
  source: { id: r.source_id, name: r.source_name, kind: r.source_kind },
  current: toVersion(r.current), latest: toVersion(r.latest)!,
  versionCount: r.version_count, updatedAt: r.updated_at,
});

export async function listDocuments(db: pg.Pool, userId: string, sourceId?: string): Promise<DocumentSummary[]> {
  const res = sourceId
    ? await db.query(`${LIST_SQL} AND d.source_id = $2 ORDER BY d.updated_at DESC`, [userId, sourceId])
    : await db.query(`${LIST_SQL} ORDER BY d.updated_at DESC`, [userId]);
  return res.rows.map(toSummary);
}

export async function getDocument(db: pg.Pool, userId: string, id: string): Promise<DocumentDetail> {
  const res = await db.query(`${LIST_SQL} AND d.id = $2`, [userId, id]);
  if (!res.rowCount) throw new HttpError(404, "Document not found");
  const versions = await db.query(
    "SELECT * FROM document_versions WHERE document_id=$1 AND user_id=$2 ORDER BY version_no DESC",
    [id, userId],
  );
  return { ...toSummary(res.rows[0]), versions: versions.rows.map((v) => toVersion(v)!) };
}

/**
 * Hard delete in one transaction: assistant answers that cited the documents are redacted,
 * then documents (and by cascade versions, chunks, overviews, pending bytes) are removed.
 */
export async function deleteDocuments(db: pg.Pool | pg.PoolClient, userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const run = async (c: pg.PoolClient | pg.Pool) => {
    const owned = await c.query("SELECT id FROM documents WHERE user_id=$1 AND id = ANY($2::uuid[]) FOR UPDATE", [userId, ids]);
    const ownedIds = owned.rows.map((r) => r.id as string);
    if (!ownedIds.length) return 0;
    await c.query(
      `UPDATE messages SET content=$3, citations='[]'::jsonb, cited_document_ids='{}', retrieval=NULL, redacted=true
       WHERE user_id=$1 AND cited_document_ids && $2::uuid[]`,
      [userId, ownedIds, REDACTED_TEXT],
    );
    await c.query("DELETE FROM documents WHERE user_id=$1 AND id = ANY($2::uuid[])", [userId, ownedIds]);
    return ownedIds.length;
  };
  return "connect" in db && typeof (db as pg.Pool).connect === "function" && !("release" in db)
    ? withTx(db as pg.Pool, run)
    : run(db);
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
