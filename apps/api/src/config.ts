import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  LOG_LEVEL: z.string().default("info"),
  DATABASE_URL: z.string().default("postgres://app:app@localhost:5433/app"),
  ADMIN_EMAILS: z.string().default(""),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  PARSER_URL: z.string().default("http://localhost:8001"),
  OLLAMA_URL: z.string().default("http://localhost:11434"),
  MODELS_DIR: z.string().default("./.models"),
  GROQ_API_KEY: z.string().default(""),
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().default(""),
  GOOGLE_PICKER_CLIENT_ID: z.string().default(""),
  GOOGLE_PICKER_API_KEY: z.string().default(""),
  MAX_FILE_MB: z.coerce.number().default(25),
  MAX_FILES_PER_REQUEST: z.coerce.number().default(200),
  MAX_TEXT_MB_PER_USER: z.coerce.number().default(50),
  EMBEDDER: z.enum(["transformers", "fake"]).default("transformers"),
  WORKER: z.enum(["on", "off"]).default("on"),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),
});

export type Config = z.infer<typeof Env> & { adminEmails: Set<string> };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.parse(env);
  return {
    ...parsed,
    adminEmails: new Set(
      parsed.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
    ),
  };
}

export const config = loadConfig();
