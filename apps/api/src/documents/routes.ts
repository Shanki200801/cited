import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../app";
import { me, requireUser } from "../auth/middleware";
import { HttpError, ah, param } from "../http";
import { readByoKey, resolveChatModel } from "../models/registry";
import { getSettings } from "../settings/service";
import { documentOverview, suggestedQuestions } from "./overview";
import { deleteDocuments, getDocument, isUuid, listDocuments } from "./service";

export function documentRoutes({ db, config }: AppDeps): Router {
  const r = Router();
  r.use(requireUser);
  const id = (raw: string | undefined) => {
    if (!raw || !isUuid(raw)) throw new HttpError(404, "Document not found");
    return raw;
  };

  r.get("/", ah(async (req, res) => {
    const sourceId = typeof req.query.sourceId === "string" && isUuid(req.query.sourceId) ? req.query.sourceId : undefined;
    res.json(await listDocuments(db, me(req).id, sourceId));
  }));
  r.get("/suggestions", ah(async (req, res) => {
    res.json(await suggestedQuestions(db, me(req).id));
  }));
  r.get("/:id", ah(async (req, res) => {
    res.json(await getDocument(db, me(req).id, id(param(req, "id"))));
  }));
  r.delete("/:id", ah(async (req, res) => {
    const n = await deleteDocuments(db, me(req).id, [id(param(req, "id"))]);
    if (!n) throw new HttpError(404, "Document not found");
    res.json({ deleted: n });
  }));
  r.post("/:id/overview", ah(async (req, res) => {
    const { model } = z.object({ model: z.string().max(200).optional() }).parse(req.body ?? {});
    const settings = await getSettings(db, config);
    // Browser models can't run server-side; fall back to the admin default for briefings.
    const ref = model && !model.startsWith("browser:") ? model : settings.defaultChatModel;
    const chat = resolveChatModel(ref, settings, config, readByoKey(req.header("x-byo-key")));
    res.json(await documentOverview(db, me(req).id, id(req.params.id as string), chat));
  }));
  r.post("/delete", ah(async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).max(1000) }).parse(req.body);
    res.json({ deleted: await deleteDocuments(db, me(req).id, ids) });
  }));
  return r;
}
