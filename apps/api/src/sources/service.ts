import path from "node:path";
import type pg from "pg";
import type { SourceKind, SourceSummary, SyncFile, SyncPlan } from "@app/shared";
import { withTx } from "../db/pool";
import { deleteDocuments, isUuid } from "../documents/service";
import { HttpError } from "../http";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toSource = (r: any): SourceSummary => ({
  id: r.id, kind: r.kind, name: r.name, config: r.config ?? {},
  lastSyncedAt: r.last_synced_at, documentCount: r.document_count ?? 0, createdAt: r.created_at,
});

export async function createSource(db: pg.Pool, userId: string, kind: SourceKind, name: string, config: Record<string, unknown> = {}) {
  const res = await db.query(
    "INSERT INTO sources(user_id, kind, name, config) VALUES ($1,$2,$3,$4) RETURNING *",
    [userId, kind, name, config],
  );
  return toSource(res.rows[0]);
}

export async function listSources(db: pg.Pool, userId: string): Promise<SourceSummary[]> {
  const res = await db.query(
    `SELECT s.*, (SELECT count(*)::int FROM documents d WHERE d.source_id = s.id) AS document_count
     FROM sources s WHERE s.user_id=$1 ORDER BY s.created_at`,
    [userId],
  );
  return res.rows.map(toSource);
}

export async function getSource(db: pg.Pool, userId: string, id: string): Promise<SourceSummary> {
  if (!isUuid(id)) throw new HttpError(404, "Source not found");
  const res = await db.query("SELECT * FROM sources WHERE id=$1 AND user_id=$2", [id, userId]);
  if (!res.rowCount) throw new HttpError(404, "Source not found");
  return toSource(res.rows[0]);
}

/** The user's default "Uploads" source, created on first use. */
export async function ensureUploadSource(db: pg.Pool, userId: string): Promise<SourceSummary> {
  const res = await db.query("SELECT * FROM sources WHERE user_id=$1 AND kind='upload' ORDER BY created_at LIMIT 1", [userId]);
  return res.rowCount ? toSource(res.rows[0]) : createSource(db, userId, "upload", "Uploads");
}

export async function deleteSource(db: pg.Pool, userId: string, id: string): Promise<void> {
  await getSource(db, userId, id);
  await withTx(db, async (c) => {
    const docs = await c.query("SELECT id FROM documents WHERE source_id=$1 AND user_id=$2", [id, userId]);
    await deleteDocuments(c, userId, docs.rows.map((r) => r.id));
    await c.query("DELETE FROM sources WHERE id=$1 AND user_id=$2", [id, userId]);
  });
}

/** Normalises a client-supplied relative path: forward slashes, no leading slash, no '..' or '.' segments. */
export function sanitizePath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..");
  return parts.join("/").slice(0, 1000);
}

export const titleFromPath = (p: string) => path.posix.basename(p) || p;

/** Compares a client manifest with what the source holds (latest non-failed version hash). */
export async function planSync(db: pg.Pool, userId: string, sourceId: string, files: SyncFile[]): Promise<SyncPlan> {
  await getSource(db, userId, sourceId);
  const res = await db.query(
    `SELECT d.id, d.external_key,
            (SELECT content_hash FROM document_versions v WHERE v.document_id = d.id AND v.status <> 'failed'
             ORDER BY version_no DESC LIMIT 1) AS hash
     FROM documents d WHERE d.source_id=$1 AND d.user_id=$2`,
    [sourceId, userId],
  );
  const existing = new Map(res.rows.map((r) => [r.external_key as string, { id: r.id as string, hash: r.hash as string | null }]));
  const plan: SyncPlan = { new: [], changed: [], unchanged: [], missing: [] };
  const seen = new Set<string>();
  for (const f of files) {
    const key = sanitizePath(f.path);
    seen.add(key);
    const e = existing.get(key);
    if (!e) plan.new.push(key);
    else if (e.hash === f.sha256) plan.unchanged.push(key);
    else plan.changed.push(key);
  }
  for (const [key, e] of existing) if (!seen.has(key)) plan.missing.push({ documentId: e.id, path: key });
  return plan;
}
