import { randomUUID } from "node:crypto";
import type pg from "pg";
import { ABSTAIN_TEXT, type ChatDetail, type ChatMessageDto, type ChatSummary, type SourceRef } from "@app/shared";
import type { Config } from "../config";
import type { Embedder } from "../embed/types";
import { HttpError } from "../http";
import type { ChatMessage, ChatModel } from "../models/types";
import { complete } from "../models/types";
import { hybridSearch, shouldAbstain, type SearchResult } from "../retrieval/search";
import { getSettings } from "../settings/service";
import { validateCitations } from "./citations";
import { buildPrompt, condensePrompt } from "./prompt";

export type ChatDeps = { db: pg.Pool; embedder: Embedder; config: Config };

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const toMessageDto = (r: any): ChatMessageDto => ({
  id: r.id, role: r.role, content: r.content, citations: r.citations ?? [], model: r.model,
  abstained: r.abstained, unverified: r.unverified, redacted: r.redacted,
  closest: r.retrieval?.closest ?? undefined, autoCited: Boolean(r.retrieval?.autoCited), createdAt: r.created_at, feedback: r.rating ?? null,
});

export async function createChat(db: pg.Pool, userId: string): Promise<ChatSummary> {
  const r = await db.query("INSERT INTO chats(user_id) VALUES ($1) RETURNING id, title, updated_at", [userId]);
  return { id: r.rows[0].id, title: r.rows[0].title, updatedAt: r.rows[0].updated_at };
}

export async function listChats(db: pg.Pool, userId: string): Promise<ChatSummary[]> {
  const r = await db.query("SELECT id, title, updated_at FROM chats WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 200", [userId]);
  return r.rows.map((x) => ({ id: x.id, title: x.title, updatedAt: x.updated_at }));
}

export async function assertChat(db: pg.Pool, userId: string, chatId: string): Promise<{ id: string; title: string }> {
  if (!isUuid(chatId)) throw new HttpError(404, "Chat not found");
  const r = await db.query("SELECT id, title FROM chats WHERE id=$1 AND user_id=$2", [chatId, userId]);
  if (!r.rowCount) throw new HttpError(404, "Chat not found");
  return r.rows[0];
}

export async function getChat(db: pg.Pool, userId: string, chatId: string): Promise<ChatDetail> {
  const chat = await assertChat(db, userId, chatId);
  const msgs = await db.query(
    `SELECT m.*, f.rating FROM messages m LEFT JOIN feedback f ON f.message_id = m.id
     WHERE m.chat_id=$1 AND m.user_id=$2 ORDER BY m.created_at, m.id`,
    [chatId, userId],
  );
  const updated = await db.query("SELECT updated_at FROM chats WHERE id=$1", [chatId]);
  return { id: chat.id, title: chat.title, updatedAt: updated.rows[0].updated_at, messages: msgs.rows.map(toMessageDto) };
}

export async function deleteChat(db: pg.Pool, userId: string, chatId: string): Promise<void> {
  await assertChat(db, userId, chatId);
  await db.query("DELETE FROM chats WHERE id=$1 AND user_id=$2", [chatId, userId]);
}

async function history(db: pg.Pool, chatId: string): Promise<ChatMessage[]> {
  const r = await db.query(
    "SELECT role, content FROM messages WHERE chat_id=$1 ORDER BY created_at DESC, id DESC LIMIT 6",
    [chatId],
  );
  return r.rows.reverse().map((m) => ({ role: m.role, content: m.content }));
}

const toSourceRefs = (r: SearchResult): SourceRef[] =>
  r.hits.map((h, i) => ({
    n: i + 1, chunkId: h.chunkId, documentId: h.documentId, title: h.title, externalKey: h.externalKey,
    pageFrom: h.pageFrom, pageTo: h.pageTo, headingPath: h.headingPath, snippet: h.text, isTable: h.isTable,
  }));

async function saveUserMessage(db: pg.Pool, userId: string, chatId: string, content: string): Promise<string> {
  const r = await db.query("INSERT INTO messages(chat_id,user_id,role,content) VALUES ($1,$2,'user',$3) RETURNING id", [chatId, userId, content]);
  await db.query(
    "UPDATE chats SET updated_at=now(), title = CASE WHEN title='New chat' THEN $2 ELSE title END WHERE id=$1",
    [chatId, content.length > 60 ? `${content.slice(0, 57)}…` : content],
  );
  return r.rows[0].id;
}

export async function saveAssistantMessage(
  db: pg.Pool, userId: string, chatId: string,
  m: { content: string; citations: SourceRef[]; model: string | null; abstained: boolean; unverified: boolean; retrieval: unknown },
): Promise<ChatMessageDto> {
  const r = await db.query(
    `INSERT INTO messages(chat_id,user_id,role,content,citations,cited_document_ids,model,abstained,unverified,retrieval)
     VALUES ($1,$2,'assistant',$3,$4,$5::uuid[],$6,$7,$8,$9) RETURNING *`,
    [chatId, userId, m.content, JSON.stringify(m.citations), [...new Set(m.citations.map((c) => c.documentId))],
     m.model, m.abstained, m.unverified, m.retrieval],
  );
  return toMessageDto(r.rows[0]);
}

export type Retrieved = {
  question: string; searchQuery: string; history: ChatMessage[]; result: SearchResult;
  sources: SourceRef[]; abstain: boolean; userMessageId: string;
};

/** Saves the question, rewrites follow-ups, retrieves, and decides whether to abstain. */
export async function retrieveForQuestion(
  deps: ChatDeps, userId: string, chatId: string, question: string,
  opts: { documentIds?: string[]; condenseWith?: ChatModel | null },
): Promise<Retrieved> {
  const settings = await getSettings(deps.db, deps.config);
  const hist = await history(deps.db, chatId);
  const userMessageId = await saveUserMessage(deps.db, userId, chatId, question);
  let searchQuery = question;
  if (hist.length) {
    if (opts.condenseWith) {
      const q = (await complete(opts.condenseWith, condensePrompt(hist, question), { maxTokens: 100, temperature: 0 })).trim();
      if (q && q.length < 500) searchQuery = q;
    } else {
      const lastUser = [...hist].reverse().find((m) => m.role === "user");
      if (lastUser) searchQuery = `${lastUser.content} ${question}`;
    }
  }
  const result = await hybridSearch(deps, userId, searchQuery, { k: settings.topK, documentIds: opts.documentIds });
  return {
    question, searchQuery, history: hist, result, sources: toSourceRefs(result),
    abstain: shouldAbstain(result, settings.abstainThreshold), userMessageId,
  };
}

export const retrievalLog = (r: Retrieved) => ({
  searchQuery: r.searchQuery, topSimilarity: r.result.topSimilarity, keywordHit: r.result.keywordHit,
  hits: r.result.hits.map((h) => ({ chunkId: h.chunkId, documentId: h.documentId, similarity: h.similarity, score: h.score })),
});

export async function saveAbstention(deps: ChatDeps, userId: string, chatId: string, r: Retrieved, model: string | null) {
  return saveAssistantMessage(deps.db, userId, chatId, {
    content: ABSTAIN_TEXT, citations: [], model, abstained: true, unverified: false,
    retrieval: { ...retrievalLog(r), closest: r.sources.slice(0, 3) },
  });
}

// ---- browser-model path: pending prompts awaiting a client-generated answer ----
type Pending = { userId: string; chatId: string; sources: SourceRef[]; retrieval: unknown; expires: number };
const pending = new Map<string, Pending>();

export function putPending(p: Omit<Pending, "expires">): string {
  const now = Date.now();
  for (const [k, v] of pending) if (v.expires < now) pending.delete(k);
  const id = randomUUID();
  pending.set(id, { ...p, expires: now + 15 * 60_000 });
  return id;
}

export function takePending(id: string, userId: string, chatId: string): Pending {
  const p = pending.get(id);
  if (!p || p.userId !== userId || p.chatId !== chatId || p.expires < Date.now()) throw new HttpError(404, "Pending answer not found or expired");
  pending.delete(id);
  return p;
}

export { buildPrompt, validateCitations };
