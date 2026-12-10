import pg from "pg";
import { config } from "../config";

export type Db = pg.Pool;
export type Conn = pg.PoolClient | pg.Pool;

export function createPool(url = config.DATABASE_URL): pg.Pool {
  return new pg.Pool({ connectionString: url, max: 10 });
}

export async function withTx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** pgvector literal for a JS number array. */
export const toVector = (v: number[]): string => `[${v.join(",")}]`;
