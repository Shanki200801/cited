import type pg from "pg";
import { toVector } from "../db/pool";
import type { Embedder } from "../embed/types";
import { rrfScores } from "./rrf";

export type Hit = {
  chunkId: string; documentId: string; versionId: string; title: string; externalKey: string;
  headingPath: string[]; pageFrom: number; pageTo: number; isTable: boolean; text: string;
  similarity: number; score: number;
};
export type SearchResult = { hits: Hit[]; topSimilarity: number; keywordHit: boolean };

const STOPWORDS = new Set(
  ("a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my " +
   "no not of on or our please should so than that the their them then there these they this to us was we were what " +
   "when where which who whom why will with would you your about tell give show find list explain describe").split(" "),
);

/** Builds an OR tsquery ('simple' config) from the meaningful terms of a question. */
export function keywordQuery(q: string): string {
  const terms = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => (t.length > 1 || /\d/.test(t)) && !STOPWORDS.has(t));
  return [...new Set(terms)].slice(0, 32).join(" | ");
}

const CANDIDATES = 30;

const SELECT = `c.id, c.document_id, c.version_id, c.text, c.heading_path, c.page_from, c.page_to, c.is_table,
                d.title, d.external_key, 1 - (c.embedding <=> $2::vector) AS sim`;
const FROM = `FROM chunks c JOIN documents d ON d.current_version_id = c.version_id AND d.user_id = $1
              WHERE c.user_id = $1 AND ($3::uuid[] IS NULL OR c.document_id = ANY($3::uuid[]))`;

/**
 * Vector top-30 ∪ keyword top-30 over the user's current versions only, fused with RRF.
 * Every query is scoped by user_id and joins on documents.current_version_id.
 */
export async function hybridSearch(
  deps: { db: pg.Pool; embedder: Embedder },
  userId: string,
  query: string,
  opts: { k?: number; documentIds?: string[] } = {},
): Promise<SearchResult> {
  const k = opts.k ?? 8;
  const qvec = toVector(await deps.embedder.embedQuery(query));
  const docFilter = opts.documentIds?.length ? opts.documentIds : null;
  const kwq = keywordQuery(query);

  const client = await deps.db.connect();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let vecRows: any[] = [], kwRows: any[] = [];
  try {
    await client.query("BEGIN");
    // Filtered HNSW: keep scanning until enough rows pass the user filter (pgvector ≥ 0.8).
    await client.query("SET LOCAL hnsw.ef_search = 100").catch(() => {});
    await client.query("SAVEPOINT s; SET LOCAL hnsw.iterative_scan = relaxed_order").catch(() => client.query("ROLLBACK TO SAVEPOINT s"));
    vecRows = (await client.query(`SELECT ${SELECT} ${FROM} ORDER BY c.embedding <=> $2::vector LIMIT ${CANDIDATES}`, [userId, qvec, docFilter])).rows;
    if (kwq) {
      kwRows = (await client.query(
        `SELECT ${SELECT}, ts_rank_cd(c.tsv, to_tsquery('simple', $4)) AS kr ${FROM} AND c.tsv @@ to_tsquery('simple', $4)
         ORDER BY kr DESC LIMIT ${CANDIDATES}`,
        [userId, qvec, docFilter, kwq],
      )).rows;
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  const byId = new Map<string, (typeof vecRows)[number]>();
  for (const r of [...vecRows, ...kwRows]) byId.set(r.id, r);
  const scores = rrfScores([vecRows.map((r) => r.id), kwRows.map((r) => r.id)]);
  const hits: Hit[] = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([id, score]) => {
      const r = byId.get(id)!;
      return {
        chunkId: r.id, documentId: r.document_id, versionId: r.version_id, title: r.title, externalKey: r.external_key,
        headingPath: r.heading_path, pageFrom: r.page_from, pageTo: r.page_to, isTable: r.is_table, text: r.text,
        similarity: Number(r.sim), score,
      };
    });

  const topSimilarity = vecRows.length ? Math.max(...vecRows.map((r) => Number(r.sim))) : 0;
  return { hits, topSimilarity, keywordHit: strongKeywordHit(kwq, kwRows[0]?.text) };
}

/** A keyword hit counts when the best keyword chunk contains most of the query's meaningful terms. */
function strongKeywordHit(kwq: string, text: string | undefined): boolean {
  if (!kwq || !text) return false;
  const terms = kwq.split(" | ");
  const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const matched = terms.filter((t) => words.has(t)).length;
  return terms.length <= 2 ? matched === terms.length : matched / terms.length >= 0.6;
}

export function shouldAbstain(r: SearchResult, threshold: number): boolean {
  if (r.hits.length === 0) return true;
  return r.topSimilarity < threshold && !r.keywordHit;
}
