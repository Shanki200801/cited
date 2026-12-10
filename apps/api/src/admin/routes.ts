import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../app";
import { requireAdmin } from "../auth/middleware";
import { HttpError, ah, param } from "../http";
import { getSettings, putSettings, SettingsSchema } from "../settings/service";

export function adminRoutes(deps: AppDeps): Router {
  const { db, config, ollama } = deps;
  const r = Router();
  r.use(requireAdmin);

  r.get("/settings", ah(async (_req, res) => { res.json(await getSettings(db, config)); }));
  r.put("/settings", ah(async (req, res) => {
    res.json(await putSettings(db, config, SettingsSchema.partial().parse(req.body)));
  }));

  r.get("/ollama", ah(async (_req, res) => {
    const s = await getSettings(db, config);
    res.json({ installed: await ollama.list(), allowList: s.ollamaPullAllowList });
  }));

  // Streams pull progress as SSE. Only allow-listed (small) models can be pulled.
  r.post("/ollama/pull", ah(async (req, res) => {
    const { name } = z.object({ name: z.string().min(1).max(100) }).parse(req.body);
    const s = await getSettings(db, config);
    if (!s.ollamaPullAllowList.includes(name)) throw new HttpError(403, "Model is not on the pull allow-list");
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    const ac = new AbortController();
    req.on("close", () => ac.abort());
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      await ollama.pull(name, (p) => send("progress", p), ac.signal);
      send("done", { name });
    } catch (e) {
      send("error", { message: (e as Error).message });
    }
    res.end();
  }));

  r.delete("/ollama/:name", ah(async (req, res) => {
    await ollama.remove(param(req, "name"));
    res.json({ ok: true });
  }));

  r.get("/evals", ah(async (_req, res) => {
    res.json((await db.query("SELECT id, config, metrics, created_at FROM eval_runs ORDER BY created_at DESC LIMIT 50")).rows);
  }));
  r.post("/evals", ah(async (req, res) => {
    const body = z.object({ config: z.record(z.string(), z.unknown()), metrics: z.record(z.string(), z.number()), report: z.string().max(200_000).optional() }).parse(req.body);
    const r2 = await db.query("INSERT INTO eval_runs(config, metrics, report) VALUES ($1,$2,$3) RETURNING id", [body.config, body.metrics, body.report ?? null]);
    res.status(201).json({ id: r2.rows[0].id });
  }));

  r.get("/stats", ah(async (_req, res) => {
    const q = await db.query(`SELECT
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM documents) AS documents,
      (SELECT count(*)::int FROM chunks) AS chunks,
      (SELECT count(*)::int FROM messages WHERE role='assistant') AS answers,
      (SELECT count(*)::int FROM messages WHERE role='assistant' AND abstained) AS abstained,
      (SELECT count(*)::int FROM feedback WHERE rating=1) AS thumbs_up,
      (SELECT count(*)::int FROM feedback WHERE rating=-1) AS thumbs_down`);
    res.json(q.rows[0]);
  }));
  return r;
}
