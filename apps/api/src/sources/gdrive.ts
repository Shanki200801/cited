import type pg from "pg";
import { isSupportedFile, type SyncPlan, type UploadResult } from "@app/shared";
import type { Config } from "../config";
import { deleteDocuments } from "../documents/service";
import { HttpError } from "../http";
import { enqueueFile } from "../ingest/pipeline";
import { EXPORTS, FOLDER, type DriveClient, type DriveFile } from "./driveClient";
import { createSource, getSource, planSync } from "./service";

export type GdriveDeps = {
  db: pg.Pool;
  config: Config;
  serviceClient: DriveClient | null;               // our service account (folder sync)
  userClient: (accessToken: string) => DriveClient; // a user's Picker token (file import)
};

const MAX_FILES = 500;

export function parseFolderId(input: string): string | null {
  const s = input.trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(s) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

/** Display name / key for a Drive file, with the export extension for Google-native types. */
const fileName = (f: DriveFile) => (EXPORTS[f.mimeType] ? `${f.name}.${EXPORTS[f.mimeType]!.ext}` : f.name);
/** Cheap change marker so unchanged files are never downloaded. */
const marker = (f: DriveFile) => `drive:${f.md5Checksum ?? f.modifiedTime ?? f.id}`;

export function createGdrive(deps: GdriveDeps) {
  const { db, config } = deps;
  const sa = config.GOOGLE_SERVICE_ACCOUNT_JSON ? JSON.parse(config.GOOGLE_SERVICE_ACCOUNT_JSON) : null;

  const requireService = () => {
    if (!deps.serviceClient) throw new HttpError(503, "Google Drive folder sync is not configured on this server");
    return deps.serviceClient;
  };

  /** The folder must have been shared with us by this user (or be owned by them). */
  async function checkFolder(userEmail: string, folderId: string): Promise<DriveFile> {
    let folder: DriveFile;
    try {
      folder = await requireService().getFile(folderId);
    } catch {
      throw new HttpError(403, `We can't see that folder. Share it with ${sa?.client_email} as Viewer, then try again.`);
    }
    if (folder.mimeType !== FOLDER) throw new HttpError(400, "That link is not a Google Drive folder");
    const allowed = [folder.sharingUser?.emailAddress, ...(folder.owners ?? []).map((o) => o.emailAddress)]
      .filter(Boolean).map((e) => e!.toLowerCase());
    if (!allowed.includes(userEmail.toLowerCase())) {
      throw new HttpError(403, "This folder was not shared by your Google account. Share it from the Google account that uses your sign-in email.");
    }
    return folder;
  }

  async function walk(folderId: string, prefix = "", out: { file: DriveFile; path: string }[] = []) {
    for (const f of await requireService().listChildren(folderId)) {
      if (out.length >= MAX_FILES) break;
      if (f.mimeType === FOLDER) await walk(f.id, `${prefix}${f.name}/`, out);
      else out.push({ file: f, path: `${prefix}${fileName(f)}` });
    }
    return out;
  }

  return {
    info() {
      return {
        serviceAccountEmail: sa?.client_email ?? null,
        pickerEnabled: Boolean(config.GOOGLE_PICKER_CLIENT_ID && config.GOOGLE_PICKER_API_KEY),
        clientId: config.GOOGLE_PICKER_CLIENT_ID || undefined,
        apiKey: config.GOOGLE_PICKER_API_KEY || undefined,
      };
    },

    async createSource(user: { id: string; email: string }, _name: string, cfg: Record<string, unknown>) {
      if (cfg.mode === "picker") return createSource(db, user.id, "gdrive", "Google Drive files", { mode: "picker" });
      const folderId = parseFolderId(String(cfg.folderUrl ?? ""));
      if (!folderId) throw new HttpError(400, "Paste a Google Drive folder link");
      const taken = await db.query(
        "SELECT user_id FROM sources WHERE kind='gdrive' AND config->>'folderId' = $1", [folderId]);
      if (taken.rows.some((r) => r.user_id !== user.id)) throw new HttpError(409, "This folder is already connected to another account");
      if (taken.rowCount) throw new HttpError(409, "You have already connected this folder");
      const folder = await checkFolder(user.email, folderId);
      return createSource(db, user.id, "gdrive", folder.name, { folderId, folderUrl: cfg.folderUrl });
    },

    async sync(user: { id: string; email: string }, sourceId: string, confirmDeletes: boolean): Promise<{ plan: SyncPlan; queued: number; deleted: number; skipped: string[] }> {
      const source = await getSource(db, user.id, sourceId);
      const folderId = String(source.config.folderId ?? "");
      if (source.kind !== "gdrive" || !folderId) throw new HttpError(400, "Not a Google Drive folder source");
      await checkFolder(user.email, folderId); // re-checked on every sync
      const files = await walk(folderId);
      const skipped: string[] = [];
      const usable = files.filter(({ file, path }) => {
        const ok = isSupportedFile(path) && Number(file.size ?? 0) <= config.MAX_FILE_MB * 1024 * 1024;
        if (!ok) skipped.push(path);
        return ok;
      });
      const plan = await planSync(db, user.id, sourceId, usable.map(({ file, path }) => ({ path, sha256: marker(file), size: Number(file.size ?? 0) })));
      const todo = new Set([...plan.new, ...plan.changed]);
      let queued = 0;
      for (const { file, path } of usable) {
        if (!todo.has(path)) continue;
        const bytes = await requireService().download(file);
        const r = await enqueueFile({ db }, user.id, { sourceId, externalKey: path, title: fileName(file), bytes, contentHash: marker(file) });
        if (!r.skipped) queued++;
      }
      let deleted = 0;
      if (confirmDeletes && plan.missing.length) deleted = await deleteDocuments(db, user.id, plan.missing.map((m) => m.documentId));
      await db.query("UPDATE sources SET last_synced_at=now() WHERE id=$1", [sourceId]);
      return { plan, queued, deleted, skipped };
    },

    async importFiles(user: { id: string }, sourceId: string, accessToken: string, fileIds: string[]): Promise<UploadResult> {
      const source = await getSource(db, user.id, sourceId);
      if (source.kind !== "gdrive") throw new HttpError(400, "Not a Google Drive source");
      const client = deps.userClient(accessToken);
      const results: UploadResult["results"] = [];
      for (const id of fileIds.slice(0, 100)) {
        let file: DriveFile;
        try { file = await client.getFile(id); } catch { results.push({ path: id, status: "rejected", reason: "not accessible" }); continue; }
        const name = fileName(file);
        if (file.mimeType === FOLDER || !isSupportedFile(name)) { results.push({ path: name, status: "rejected", reason: "unsupported file type" }); continue; }
        if (Number(file.size ?? 0) > config.MAX_FILE_MB * 1024 * 1024) { results.push({ path: name, status: "rejected", reason: "too large" }); continue; }
        const bytes = await client.download(file);
        const r = await enqueueFile({ db }, user.id, { sourceId, externalKey: `drive/${file.id}/${name}`, title: name, bytes, contentHash: marker(file) });
        results.push({ path: name, status: r.skipped ? "unchanged" : "queued", documentId: r.documentId });
      }
      return { results };
    },
  };
}

export type Gdrive = ReturnType<typeof createGdrive>;
