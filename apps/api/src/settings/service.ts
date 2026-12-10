import type pg from "pg";
import { z } from "zod";
import type { Settings } from "@app/shared";
import type { Config } from "../config";
import { ALLOWED_EMBEDDERS } from "../embed/types";

export const SettingsSchema = z.object({
  defaultChatModel: z.string().min(3),
  allowedChatModels: z.array(z.string().min(3)).max(50),
  providersEnabled: z.object({ groq: z.boolean(), ollama: z.boolean(), openaiCompatible: z.boolean(), browser: z.boolean() }),
  embedderId: z.enum(ALLOWED_EMBEDDERS),
  abstainThreshold: z.number().min(0).max(1),
  topK: z.number().int().min(1).max(20),
  ollamaPullAllowList: z.array(z.string().min(1)).max(50),
});

export function defaultSettings(config: Config): Settings {
  return {
    defaultChatModel: config.GROQ_API_KEY ? "groq:openai/gpt-oss-120b" : "ollama:qwen2.5:1.5b-instruct",
    allowedChatModels: [
      "groq:openai/gpt-oss-120b",
      "groq:openai/gpt-oss-20b",
      "groq:qwen/qwen3.8-27b",
      "ollama:qwen2.5:1.5b-instruct",
      "ollama:qwen2.5:3b-instruct",
      "ollama:llama3.2:3b",
    ],
    providersEnabled: { groq: true, ollama: true, openaiCompatible: true, browser: true },
    embedderId: ALLOWED_EMBEDDERS[0],
    abstainThreshold: 0.55, // from the eval sweep: blocks no answerable golden question (evals/README numbers)
    topK: 6,
    ollamaPullAllowList: [
      "qwen2.5:0.5b-instruct", "qwen2.5:1.5b-instruct", "qwen2.5:3b-instruct",
      "llama3.2:1b", "llama3.2:3b", "gemma3:1b", "smollm2:1.7b",
    ],
  };
}

export async function getSettings(db: pg.Pool, config: Config): Promise<Settings> {
  const res = await db.query("SELECT value FROM settings WHERE key='app'");
  return { ...defaultSettings(config), ...(res.rows[0]?.value ?? {}) };
}

export async function putSettings(db: pg.Pool, config: Config, patch: Partial<Settings>): Promise<Settings> {
  const next = SettingsSchema.parse({ ...(await getSettings(db, config)), ...patch });
  await db.query(
    `INSERT INTO settings(key, value) VALUES ('app', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`,
    [next],
  );
  return next;
}
