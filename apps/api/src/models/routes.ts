import { Router } from "express";
import type { AppDeps } from "../app";
import { requireUser } from "../auth/middleware";
import { ah } from "../http";
import { getSettings } from "../settings/service";
import { listModels } from "./registry";

export function modelRoutes(deps: AppDeps): Router {
  const r = Router();
  r.use(requireUser);
  r.get("/", ah(async (_req, res) => {
    const settings = await getSettings(deps.db, deps.config);
    const installed = await deps.ollama.list();
    res.json({ default: settings.defaultChatModel, models: listModels(settings, deps.config, installed) });
  }));
  return r;
}
