import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import multer from "multer";
import { z } from "zod";
import { isSupportedFile, type UploadResult } from "@app/shared";
import type { AppDeps } from "../app";
import { me, requireUser } from "../auth/middleware";
import { HttpError, ah, param } from "../http";
import { enqueueFile } from "../ingest/pipeline";
import { createSource, deleteSource, ensureUploadSource, getSource, listSources, planSync, sanitizePath, titleFromPath } from "./service";

const CreateSource = z.object({
  kind: z.enum(["upload", "folder", "gdrive"]),
  name: z.string().trim().min(1).max(200),
  config: z.record(z.string(), z.unknown()).optional(),
});

export function sourceRoutes(deps: AppDeps): Router {
  const { db, config } = deps;
  const r = Router();
  r.use(requireUser);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.floor(config.MAX_FILE_MB * 1024 * 1024), files: config.MAX_FILES_PER_REQUEST },
  }).array("files");

  r.get("/", ah(async (req, res) => { res.json(await listSources(db, me(req).id)); }));

  r.post("/", ah(async (req, res) => {
    const body = CreateSource.parse(req.body);
    if (body.kind === "gdrive" && deps.gdrive) {
      res.status(201).json(await deps.gdrive.createSource(me(req), body.name, body.config ?? {}));
      return;
    }
    res.status(201).json(await createSource(db, me(req).id, body.kind, body.name, body.config ?? {}));
  }));

  r.delete("/:id", ah(async (req, res) => {
    await deleteSource(db, me(req).id, param(req, "id"));
    res.json({ ok: true });
  }));

  r.post("/:id/sync", ah(async (req, res) => {
    if (!deps.gdrive) throw new HttpError(503, "Google Drive is not configured on this server");
    const { confirmDeletes } = z.object({ confirmDeletes: z.boolean().default(false) }).parse(req.body ?? {});
    res.json(await deps.gdrive.sync(me(req), param(req, "id"), confirmDeletes));
  }));

  r.post("/:id/gdrive-files", ah(async (req, res) => {
    if (!deps.gdrive) throw new HttpError(503, "Google Drive is not configured on this server");
    const { accessToken, fileIds } = z.object({ accessToken: z.string().min(10).max(4096), fileIds: z.array(z.string().regex(/^[A-Za-z0-9_-]+$/)).min(1).max(100) }).parse(req.body);
    res.json(await deps.gdrive.importFiles(me(req), param(req, "id"), accessToken, fileIds));
  }));

  r.post("/:id/sync-plan", ah(async (req, res) => {
    const { files } = z.object({
      files: z.array(z.object({ path: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().nonnegative() })).max(20000),
    }).parse(req.body);
    res.json(await planSync(db, me(req).id, param(req, "id"), files));
  }));

  const handleFiles = async (req: Request, sourceId: string): Promise<UploadResult> => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const rawPaths = req.body?.paths;
    const paths: string[] = Array.isArray(rawPaths) ? rawPaths : rawPaths ? [rawPaths] : [];
    const results: UploadResult["results"] = [];
    for (const [i, f] of files.entries()) {
      const original = Buffer.from(f.originalname, "latin1").toString("utf8");
      const p = sanitizePath(paths[i] ?? original) || original;
      if (!isSupportedFile(p)) {
        results.push({ path: p, status: "rejected", reason: "unsupported file type" });
        continue;
      }
      if (f.size === 0) {
        results.push({ path: p, status: "rejected", reason: "empty file" });
        continue;
      }
      const hash = createHash("sha256").update(f.buffer).digest("hex");
      const out = await enqueueFile(deps, me(req).id, {
        sourceId, externalKey: p, title: titleFromPath(p), mime: f.mimetype, bytes: f.buffer, contentHash: hash,
      });
      results.push({ path: p, status: out.skipped ? "unchanged" : "queued", documentId: out.documentId });
    }
    await db.query("UPDATE sources SET last_synced_at=now() WHERE id=$1", [sourceId]);
    return { results };
  };

  // Convenience: upload into the user's default "Uploads" source.
  r.post("/default/files", upload, ah(async (req, res) => {
    const src = await ensureUploadSource(db, me(req).id);
    res.json({ sourceId: src.id, ...(await handleFiles(req, src.id)) });
  }));

  r.post("/:id/files", ah(async (req, _res, next) => {
    await getSource(db, me(req).id, param(req, "id")); // ownership before reading the body
    next();
  }), upload, ah(async (req, res) => {
    res.json(await handleFiles(req, param(req, "id")));
  }));

  return r;
}
