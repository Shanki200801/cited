import type pg from "pg";
import request from "supertest";
import { createApp, type AppDeps } from "../../src/app";
import { loadConfig } from "../../src/config";

export function testConfig(overrides: Record<string, string> = {}) {
  return loadConfig({ ...process.env, ADMIN_EMAILS: "admin@test.io", EMBEDDER: "fake", WORKER: "off", ...overrides });
}

export function makeApp(db: pg.Pool, extra: Partial<AppDeps> = {}) {
  const ollama = { list: async () => [], pull: async () => {}, remove: async () => {} };
  return createApp({ db, config: testConfig(), ollama, ...extra } as AppDeps);
}

/** Returns a supertest agent that is signed up + logged in (cookie kept). */
export async function signedIn(app: ReturnType<typeof makeApp>, email: string, password = "password123") {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ email, password });
  if (res.status !== 201) throw new Error(`signup failed ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}
