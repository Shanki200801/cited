// Response/request shapes shared by api and web.

export type Role = "user" | "admin";
export type User = { id: string; email: string; role: Role };

export type SourceKind = "upload" | "folder" | "gdrive";
export type SourceSummary = {
  id: string; kind: SourceKind; name: string; config: Record<string, unknown>;
  lastSyncedAt: string | null; documentCount: number; createdAt: string;
};

export type VersionStatus = "queued" | "parsing" | "embedding" | "ready" | "failed" | "superseded";
export type VersionSummary = {
  id: string; versionNo: number; status: VersionStatus; error: string | null;
  pageCount: number | null; warnings: string[]; createdAt: string;
};
export type DocumentSummary = {
  id: string; title: string; externalKey: string; mime: string;
  source: { id: string; name: string; kind: SourceKind };
  current: VersionSummary | null;   // the version answers come from
  latest: VersionSummary;           // newest version (may be processing / failed)
  versionCount: number; updatedAt: string;
};
export type DocumentDetail = DocumentSummary & { versions: VersionSummary[] };

export type UploadResult = {
  results: { path: string; status: "queued" | "unchanged" | "rejected"; reason?: string; documentId?: string }[];
};

export type SyncFile = { path: string; sha256: string; size: number };
export type SyncPlan = { new: string[]; changed: string[]; unchanged: string[]; missing: { documentId: string; path: string }[] };

export const ABSTAIN_TEXT = "I couldn't find this in your documents.";
export const REDACTED_TEXT = "[answer removed — a source document was deleted]";

// ---- models ----
export type Provider = "groq" | "ollama" | "openai-compatible" | "browser";
export type ModelInfo = {
  ref: string;            // "provider:model"
  provider: Provider;
  model: string;
  label: string;
  privacy: string;        // where the question + retrieved passages go
  available: boolean;     // installed / configured
  note?: string;
};
export type ModelsResponse = { default: string; models: ModelInfo[] };

export type Settings = {
  defaultChatModel: string;
  allowedChatModels: string[];
  providersEnabled: { groq: boolean; ollama: boolean; openaiCompatible: boolean; browser: boolean };
  embedderId: string;
  abstainThreshold: number;
  topK: number;
  ollamaPullAllowList: string[];
};

/** WebLLM models users may download into their browser (WebGPU). */
export const BROWSER_MODELS = [
  { model: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", label: "Qwen2.5 1.5B (browser, ~1.1 GB)" },
  { model: "Llama-3.2-1B-Instruct-q4f16_1-MLC", label: "Llama 3.2 1B (browser, ~0.9 GB)" },
  { model: "Phi-3.5-mini-instruct-q4f16_1-MLC", label: "Phi 3.5 mini (browser, ~2.2 GB)" },
] as const;

export function parseModelRef(ref: string): { provider: Provider; model: string } | null {
  const i = ref.indexOf(":");
  if (i < 0) return null;
  const provider = ref.slice(0, i) as Provider;
  if (!["groq", "ollama", "openai-compatible", "browser"].includes(provider)) return null;
  const model = ref.slice(i + 1);
  return model ? { provider, model } : null;
}

// ---- chat ----
export type SourceRef = {
  n: number; chunkId: string; documentId: string; title: string; externalKey: string;
  pageFrom: number; pageTo: number; headingPath: string[]; snippet: string; isTable: boolean;
};
export type Citation = SourceRef;
export type ChatMessageDto = {
  id: string; role: "user" | "assistant"; content: string; citations: Citation[];
  model: string | null; abstained: boolean; unverified: boolean; redacted: boolean;
  closest?: SourceRef[]; autoCited?: boolean; createdAt: string; feedback?: 1 | -1 | null;
};
export type ChatSummary = { id: string; title: string; updatedAt: string };
export type ChatDetail = ChatSummary & { messages: ChatMessageDto[] };
export type PrepareResponse =
  | { abstained: true; message: ChatMessageDto; userMessageId: string }
  | { abstained: false; pendingId: string; messages: { role: "system" | "user" | "assistant"; content: string }[]; sources: SourceRef[]; userMessageId: string };
