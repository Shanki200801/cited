import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import type pg from "pg";
import { pinoHttp } from "pino-http";
import { loadUser, requireUser as loadUserRequired } from "./auth/middleware";
import { authRoutes } from "./auth/routes";
import { documentRoutes } from "./documents/routes";
import type { Embedder } from "./embed/types";
import type { Parser } from "./ingest/parserClient";
import { sourceRoutes } from "./sources/routes";
import { adminRoutes } from "./admin/routes";
import { chatRoutes, messageRoutes } from "./chat/routes";
import { modelRoutes } from "./models/routes";
import type { OllamaAdmin } from "./models/ollamaAdmin";
import type { Config } from "./config";
import { HttpError } from "./http";
import { logger } from "./logger";

export { HttpError } from "./http";

export type AppDeps = {
  db: pg.Pool;
  config: Config;
  parser: Parser;
  embedder: Embedder;
  ollama: OllamaAdmin;
  // Filled in by later features (optional so tests can omit them).
  gdrive?: {
    info(): { serviceAccountEmail: string | null; pickerEnabled: boolean; clientId?: string; apiKey?: string };
    createSource(user: { id: string; email: string }, name: string, config: Record<string, unknown>): Promise<unknown>;
  };
};

export function createApp(deps: AppDeps): express.Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: process.env.NODE_ENV !== "test" }));
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  if (deps.db) {
    app.use("/api", loadUser(deps.db));
    app.use("/api/auth", authRoutes(deps));
    app.use("/api/sources", sourceRoutes(deps));
    app.use("/api/documents", documentRoutes(deps));
    app.use("/api/models", modelRoutes(deps));
    app.use("/api/admin", adminRoutes(deps));
    app.use("/api/chats", chatRoutes(deps));
    app.use("/api/messages", messageRoutes(deps));
    app.get("/api/gdrive/info", loadUserRequired, (_req, res) => {
      res.json(deps.gdrive?.info() ?? { serviceAccountEmail: null, pickerEnabled: false });
    });
  }

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    if (err?.name === "ZodError") {
      res.status(400).json({ error: err.issues?.[0]?.message ?? "Invalid request", details: err.issues });
      return;
    }
    if (err?.type === "entity.too.large" || err?.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: "Upload too large" });
      return;
    }
    req.log?.error({ err }, "unhandled error");
    res.status(500).json({ error: "Internal error" });
  };
  app.use(onError);
  return app;
}
