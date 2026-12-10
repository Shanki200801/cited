import type pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb } from "./helpers/db";
import { makeApp } from "./helpers/app";

let db: pg.Pool;
let app: ReturnType<typeof makeApp>;
beforeAll(async () => { db = await freshDb(); app = makeApp(db); });
afterAll(async () => { await db.end(); });

describe("auth", () => {
  it("signup sets a session; me returns the user", async () => {
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/signup").send({ email: "Ann@Example.com", password: "password123" });
    expect(res.status).toBe(201);
    expect(res.headers["set-cookie"]?.[0]).toMatch(/sid=.*HttpOnly/i);
    const me = await agent.get("/api/auth/me");
    expect(me.body).toMatchObject({ email: "ann@example.com", role: "user" });
  });

  it("duplicate email → 409", async () => {
    await request(app).post("/api/auth/signup").send({ email: "dup@x.io", password: "password123" });
    const res = await request(app).post("/api/auth/signup").send({ email: "DUP@x.io", password: "password123" });
    expect(res.status).toBe(409);
  });

  it("short password → 400", async () => {
    const res = await request(app).post("/api/auth/signup").send({ email: "s@x.io", password: "short" });
    expect(res.status).toBe(400);
  });

  it("wrong password and unknown email give the same 401", async () => {
    await request(app).post("/api/auth/signup").send({ email: "b@x.io", password: "password123" });
    const a = await request(app).post("/api/auth/login").send({ email: "b@x.io", password: "nope-nope" });
    const b = await request(app).post("/api/auth/login").send({ email: "zz@x.io", password: "nope-nope" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
  });

  it("login works and logout invalidates the session", async () => {
    await request(app).post("/api/auth/signup").send({ email: "c@x.io", password: "password123" });
    const agent = request.agent(app);
    expect((await agent.post("/api/auth/login").send({ email: "c@x.io", password: "password123" })).status).toBe(200);
    expect((await agent.get("/api/auth/me")).status).toBe(200);
    await agent.post("/api/auth/logout");
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });

  it("admin email gets admin role", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/signup").send({ email: "admin@test.io", password: "password123" });
    expect((await agent.get("/api/auth/me")).body.role).toBe("admin");
  });

  it("deleting the account erases the user and everything they own", async () => {
    const agent = request.agent(app);
    const u = (await agent.post("/api/auth/signup").send({ email: "gone@x.io", password: "password123" })).body;
    await db.query("INSERT INTO sources(user_id,kind,name) VALUES ($1,'upload','U')", [u.id]);
    await db.query("INSERT INTO chats(user_id) VALUES ($1)", [u.id]);
    expect((await agent.delete("/api/auth/account")).status).toBe(200);
    const left = await db.query("SELECT (SELECT count(*) FROM users WHERE id=$1)::int + (SELECT count(*) FROM sources WHERE user_id=$1)::int + (SELECT count(*) FROM chats WHERE user_id=$1)::int AS n", [u.id]);
    expect(left.rows[0].n).toBe(0);
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });

  it("me without cookie → 401", async () => {
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
  });
});
