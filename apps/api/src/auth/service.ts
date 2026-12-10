import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import type pg from "pg";
import { HttpError } from "../http";

export type SessionUser = { id: string; email: string; role: "user" | "admin" };

const SESSION_DAYS = 30;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
// Verifying against a dummy hash keeps timing similar for unknown emails.
const DUMMY_HASH = await hash("not-a-real-password");

export async function signup(db: pg.Pool, adminEmails: Set<string>, email: string, password: string): Promise<SessionUser> {
  const normalized = email.trim().toLowerCase();
  const role = adminEmails.has(normalized) ? "admin" : "user";
  const res = await db.query(
    "INSERT INTO users(email, password_hash, role) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id, email, role",
    [normalized, await hash(password), role],
  );
  if (res.rowCount === 0) throw new HttpError(409, "An account with this email already exists");
  return res.rows[0];
}

export async function login(db: pg.Pool, email: string, password: string): Promise<SessionUser> {
  const res = await db.query("SELECT id, email, role, password_hash FROM users WHERE email = $1", [email.trim().toLowerCase()]);
  const row = res.rows[0];
  const ok = await verify(row?.password_hash ?? DUMMY_HASH, password);
  if (!row || !ok) throw new HttpError(401, "Invalid email or password");
  return { id: row.id, email: row.email, role: row.role };
}

export async function createSession(db: pg.Pool, userId: string): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await db.query("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES ($1,$2,$3)", [sha256(token), userId, expires]);
  return { token, expires };
}

export async function userForToken(db: pg.Pool, token: string): Promise<SessionUser | null> {
  const res = await db.query(
    `SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  return res.rows[0] ?? null;
}

export async function destroySession(db: pg.Pool, token: string): Promise<void> {
  await db.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
}
