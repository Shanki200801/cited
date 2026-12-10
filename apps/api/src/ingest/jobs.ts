import type pg from "pg";
import type { Conn } from "../db/pool";

export type Job = { id: string; kind: string; payload: Record<string, unknown>; attempts: number };
export const MAX_ATTEMPTS = 3;

export async function enqueueJob(c: Conn, kind: string, payload: Record<string, unknown>): Promise<void> {
  await c.query("INSERT INTO jobs(kind, payload) VALUES ($1,$2)", [kind, payload]);
}

/** Atomically claims the next runnable job (SKIP LOCKED makes concurrent workers safe). */
export async function claimJob(db: pg.Pool, order: "asc" | "desc" = "asc"): Promise<Job | null> {
  const res = await db.query(
    `UPDATE jobs SET status='running', attempts = attempts + 1, updated_at = now()
     WHERE id = (SELECT id FROM jobs WHERE status='queued' AND run_after <= now()
                 ORDER BY id ${order === "desc" ? "DESC" : "ASC"} FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, kind, payload, attempts`,
  );
  return res.rows[0] ?? null;
}

export async function completeJob(db: pg.Pool, id: string): Promise<void> {
  await db.query("UPDATE jobs SET status='done', updated_at=now() WHERE id=$1", [id]);
}

/** Retries with backoff until MAX_ATTEMPTS, then marks failed. Returns true when it gave up. */
export async function failJob(db: pg.Pool, job: Job, err: unknown): Promise<boolean> {
  const giveUp = job.attempts >= MAX_ATTEMPTS;
  await db.query(
    `UPDATE jobs SET status=$2, last_error=$3, run_after = now() + ($4 || ' seconds')::interval, updated_at=now() WHERE id=$1`,
    [job.id, giveUp ? "failed" : "queued", String((err as Error)?.message ?? err).slice(0, 500), String(5 * 2 ** job.attempts)],
  );
  return giveUp;
}

/** Jobs left 'running' by a crashed process go back to the queue. */
export async function requeueStale(db: pg.Pool): Promise<void> {
  await db.query("UPDATE jobs SET status='queued' WHERE status='running' AND updated_at < now() - interval '10 minutes'");
}
