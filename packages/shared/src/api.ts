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
