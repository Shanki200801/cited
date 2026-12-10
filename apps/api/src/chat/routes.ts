import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../app";
import { me, requireUser } from "../auth/middleware";
import { HttpError, ah, param } from "../http";
import { readByoKey, resolveChatModel } from "../models/registry";
import { getSettings } from "../settings/service";
import {
  assertChat, buildPrompt, createChat, deleteChat, getChat, listChats, putPending, retrievalLog, retrieveForQuestion,
  saveAbstention, saveAssistantMessage, takePending, validateCitations,
} from "./service";

const Ask = z.object({
  content: z.string().trim().min(1).max(4000),
  model: z.string().max(200).optional(),
  documentIds: z.array(z.string().uuid()).max(500).optional(),
});

export function chatRoutes(deps: AppDeps): Router {
  const { db, config } = deps;
  const r = Router();
  r.use(requireUser);

  r.get("/", ah(async (req, res) => { res.json(await listChats(db, me(req).id)); }));
  r.post("/", ah(async (req, res) => { res.status(201).json(await createChat(db, me(req).id)); }));
  r.get("/:id", ah(async (req, res) => { res.json(await getChat(db, me(req).id, param(req, "id"))); }));
  r.delete("/:id", ah(async (req, res) => { await deleteChat(db, me(req).id, param(req, "id")); res.json({ ok: true }); }));

  // Server-side model: retrieval + generation, streamed as SSE.
  r.post("/:id/messages", ah(async (req, res) => {
    const user = me(req);
    const chatId = param(req, "id");
    await assertChat(db, user.id, chatId);
    const body = Ask.parse(req.body);
    const settings = await getSettings(db, config);
    const ref = body.model ?? settings.defaultChatModel;
    const model = resolveChatModel(ref, settings, config, readByoKey(req.header("x-byo-key"))); // throws 4xx before streaming

    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const ac = new AbortController();
    res.on("close", () => { if (!res.writableFinished) ac.abort(); });

    try {
      const ret = await retrieveForQuestion(deps, user.id, chatId, body.content, { documentIds: body.documentIds, condenseWith: model });
      if (ret.abstain) {
        const message = await saveAbstention(deps, user.id, chatId, ret, ref);
        send("sources", { sources: [], retrieval: { topSimilarity: ret.result.topSimilarity, keywordHit: ret.result.keywordHit } });
        send("done", { message });
        res.end();
        return;
      }
      send("sources", { sources: ret.sources, retrieval: { topSimilarity: ret.result.topSimilarity, keywordHit: ret.result.keywordHit } });
      let answer = "";
      for await (const t of model.stream(buildPrompt(body.content, ret.history, ret.sources), { signal: ac.signal })) {
        answer += t;
        send("token", { t });
      }
      const v = validateCitations(answer, ret.sources);
      const message = await saveAssistantMessage(db, user.id, chatId, {
        content: v.content, citations: v.citations, model: ref, abstained: v.abstained, unverified: v.unverified,
        retrieval: { ...retrievalLog(ret), autoCited: v.autoCited },
      });
      send("done", { message });
    } catch (e) {
      if (!ac.signal.aborted) {
        req.log?.error({ err: e }, "chat failed");
        send("error", { message: e instanceof HttpError ? e.message : "The model failed to answer. Try again or pick another model." });
      }
    }
    res.end();
  }));

  // Browser model, step 1: retrieval + prompt; the browser generates the answer.
  r.post("/:id/prepare", ah(async (req, res) => {
    const user = me(req);
    const chatId = param(req, "id");
    await assertChat(db, user.id, chatId);
    const body = Ask.parse(req.body);
    const ret = await retrieveForQuestion(deps, user.id, chatId, body.content, { documentIds: body.documentIds, condenseWith: null });
    if (ret.abstain) {
      const message = await saveAbstention(deps, user.id, chatId, ret, body.model ?? null);
      res.json({ abstained: true, message, userMessageId: ret.userMessageId });
      return;
    }
    const pendingId = putPending({ userId: user.id, chatId, sources: ret.sources, retrieval: retrievalLog(ret) });
    res.json({ abstained: false, pendingId, messages: buildPrompt(body.content, ret.history, ret.sources), sources: ret.sources, userMessageId: ret.userMessageId });
  }));

  // Browser model, step 2: validate citations against the sources we handed out, then store.
  r.post("/:id/complete", ah(async (req, res) => {
    const user = me(req);
    const chatId = param(req, "id");
    const body = z.object({ pendingId: z.string(), content: z.string().max(20000), model: z.string().startsWith("browser:").max(200) }).parse(req.body);
    const p = takePending(body.pendingId, user.id, chatId);
    const v = validateCitations(body.content, p.sources);
    res.json(await saveAssistantMessage(db, user.id, chatId, {
      content: v.content, citations: v.citations, model: body.model, abstained: v.abstained, unverified: v.unverified,
      retrieval: { ...(p.retrieval as object), autoCited: v.autoCited },
    }));
  }));

  return r;
}

export function messageRoutes({ db }: AppDeps): Router {
  const r = Router();
  r.use(requireUser);
  r.post("/:id/feedback", ah(async (req, res) => {
    const { rating, note } = z.object({ rating: z.union([z.literal(1), z.literal(-1)]), note: z.string().max(2000).optional() }).parse(req.body);
    const id = param(req, "id");
    const ok = /^[0-9a-f-]{36}$/i.test(id) && (await db.query("SELECT 1 FROM messages WHERE id=$1 AND user_id=$2 AND role='assistant'", [id, me(req).id])).rowCount;
    if (!ok) throw new HttpError(404, "Message not found");
    await db.query(
      `INSERT INTO feedback(message_id,user_id,rating,note) VALUES ($1,$2,$3,$4)
       ON CONFLICT (message_id) DO UPDATE SET rating=$3, note=$4, created_at=now()`,
      [id, me(req).id, rating, note ?? null],
    );
    res.json({ ok: true });
  }));
  return r;
}
