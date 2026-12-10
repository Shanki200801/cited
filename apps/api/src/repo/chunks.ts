import type pg from "pg";
import { toVector } from "../db/pool";
import type { Chunk } from "../ingest/chunker";

export async function insertChunks(
  c: pg.PoolClient | pg.Pool,
  ids: { versionId: string; documentId: string; userId: string },
  chunks: Chunk[],
  vectors: number[][],
): Promise<void> {
  const BATCH = 100;
  for (let i = 0; i < chunks.length; i += BATCH) {
    const slice = chunks.slice(i, i + BATCH);
    const params: unknown[] = [];
    const rows = slice.map((ch, j) => {
      const b = params.length;
      params.push(ids.versionId, ids.documentId, ids.userId, ch.ord, ch.text, ch.headingPath, ch.pageFrom, ch.pageTo, ch.isTable, ch.tokens, toVector(vectors[i + j]!));
      return `(${Array.from({ length: 11 }, (_, k) => `$${b + k + 1}`).join(",")})`;
    });
    await c.query(
      `INSERT INTO chunks(version_id, document_id, user_id, ord, text, heading_path, page_from, page_to, is_table, tokens, embedding) VALUES ${rows.join(",")}`,
      params,
    );
  }
}
