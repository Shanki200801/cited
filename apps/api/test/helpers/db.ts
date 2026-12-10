import pg from "pg";
import { createPool } from "../../src/db/pool";
import { migrate } from "../../src/db/migrate";

/** Creates (once) the test database and resets its schema. Call in beforeAll. */
export async function freshDb(): Promise<pg.Pool> {
  const url = new URL(process.env.DATABASE_URL!);
  const dbName = url.pathname.slice(1);
  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: "/postgres" }).toString() });
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
  const pool = createPool(url.toString());
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(pool);
  return pool;
}
