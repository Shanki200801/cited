import type {
  ChatDetail, ChatMessageDto, ChatSummary, DocumentDetail, DocumentSummary, ModelsResponse, PrepareResponse,
  Settings, SourceKind, SourceRef, SourceSummary, SyncFile, SyncPlan, UploadResult, User,
} from "@app/shared";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json", ...init.headers } : init.headers,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = (await res.json()).error ?? msg; } catch { /* not json */ }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}
const json = (body: unknown) => JSON.stringify(body);

export const api = {
  me: () => req<User>("/auth/me"),
  signup: (email: string, password: string) => req<User>("/auth/signup", { method: "POST", body: json({ email, password }) }),
  login: (email: string, password: string) => req<User>("/auth/login", { method: "POST", body: json({ email, password }) }),
  logout: () => req<{ ok: true }>("/auth/logout", { method: "POST" }),
  deleteAccount: () => req<{ ok: true }>("/auth/account", { method: "DELETE" }),

  sources: () => req<SourceSummary[]>("/sources"),
  createSource: (kind: SourceKind, name: string, config?: Record<string, unknown>) =>
    req<SourceSummary>("/sources", { method: "POST", body: json({ kind, name, config }) }),
  deleteSource: (id: string) => req<{ ok: true }>(`/sources/${id}`, { method: "DELETE" }),
  syncPlan: (id: string, files: SyncFile[]) => req<SyncPlan>(`/sources/${id}/sync-plan`, { method: "POST", body: json({ files }) }),
  uploadFiles: (sourceId: string | "default", files: { file: File; path: string }[]) => {
    const fd = new FormData();
    for (const f of files) { fd.append("files", f.file, f.file.name); fd.append("paths", f.path); }
    return req<UploadResult & { sourceId?: string }>(`/sources/${sourceId}/files`, { method: "POST", body: fd });
  },
  gdriveInfo: () => req<{ serviceAccountEmail: string | null; pickerEnabled: boolean; clientId?: string; apiKey?: string }>("/gdrive/info"),
  syncDrive: (sourceId: string, confirmDeletes = false) =>
    req<{ plan: SyncPlan; queued: number; deleted: number }>(`/sources/${sourceId}/sync`, { method: "POST", body: json({ confirmDeletes }) }),
  importDriveFiles: (sourceId: string, accessToken: string, fileIds: string[]) =>
    req<UploadResult>(`/sources/${sourceId}/gdrive-files`, { method: "POST", body: json({ accessToken, fileIds }) }),

  documents: () => req<DocumentSummary[]>("/documents"),
  document: (id: string) => req<DocumentDetail>(`/documents/${id}`),
  deleteDocuments: (ids: string[]) => req<{ deleted: number }>("/documents/delete", { method: "POST", body: json({ ids }) }),
  suggestions: () => req<{ question: string; documentId: string; title: string }[]>("/documents/suggestions"),
  overview: (id: string, model?: string) =>
    req<{ summary: string; keyPoints: string[]; suggestedQuestions: string[]; citations: SourceRef[] }>(`/documents/${id}/overview`, { method: "POST", body: json({ model }) }),

  chats: () => req<ChatSummary[]>("/chats"),
  chat: (id: string) => req<ChatDetail>(`/chats/${id}`),
  createChat: () => req<ChatSummary>("/chats", { method: "POST", body: "{}" }),
  deleteChat: (id: string) => req<{ ok: true }>(`/chats/${id}`, { method: "DELETE" }),
  prepare: (chatId: string, content: string, documentIds?: string[], model?: string) =>
    req<PrepareResponse>(`/chats/${chatId}/prepare`, { method: "POST", body: json({ content, documentIds, model }) }),
  complete: (chatId: string, pendingId: string, content: string, model: string) =>
    req<ChatMessageDto>(`/chats/${chatId}/complete`, { method: "POST", body: json({ pendingId, content, model }) }),
  feedback: (messageId: string, rating: 1 | -1) => req<{ ok: true }>(`/messages/${messageId}/feedback`, { method: "POST", body: json({ rating }) }),

  models: () => req<ModelsResponse>("/models"),
  adminSettings: () => req<Settings>("/admin/settings"),
  saveAdminSettings: (s: Partial<Settings>) => req<Settings>("/admin/settings", { method: "PUT", body: json(s) }),
  ollama: () => req<{ installed: { name: string; size: number }[]; allowList: string[] }>("/admin/ollama"),
  removeOllama: (name: string) => req<{ ok: true }>(`/admin/ollama/${encodeURIComponent(name)}`, { method: "DELETE" }),
  stats: () => req<Record<string, number>>("/admin/stats"),
  evalRuns: () => req<{ id: string; config: Record<string, unknown>; metrics: Record<string, number>; created_at: string }[]>("/admin/evals"),
};

export type SseHandlers = { [event: string]: (data: any) => void }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** POSTs JSON and dispatches the server-sent events in the streamed response. */
export async function postSse(path: string, body: unknown, handlers: SseHandlers, init: { signal?: AbortSignal; headers?: Record<string, string> } = {}) {
  const res = await fetch(`/api${path}`, {
    method: "POST", credentials: "same-origin", signal: init.signal,
    headers: { "Content-Type": "application/json", ...init.headers }, body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    let msg = `Request failed (${res.status})`;
    try { msg = (await res.json()).error ?? msg; } catch { /* ignore */ }
    throw new ApiError(res.status, msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (ev && data) handlers[ev]?.(JSON.parse(data));
    }
  }
}
