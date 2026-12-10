import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { logger } from "./logger";

// Grows as features land (db pool, embedder, models...). Routes receive it explicitly.
export type AppDeps = Record<string, unknown>;

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export function createApp(_deps: AppDeps): express.Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(pinoHttp({ logger, autoLogging: process.env.NODE_ENV !== "test" }));
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    if (err?.name === "ZodError") {
      res.status(400).json({ error: "Invalid request", details: err.issues });
      return;
    }
    req.log?.error({ err }, "unhandled error");
    res.status(500).json({ error: "Internal error" });
  };
  app.use(onError);
  return app;
}
