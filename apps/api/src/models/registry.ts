import { BROWSER_MODELS, parseModelRef, type ModelInfo, type Settings } from "@app/shared";
import type { Config } from "../config";
import { HttpError } from "../http";
import type { OllamaModel } from "./ollamaAdmin";
import { createOpenAICompatibleModel, withFallback } from "./openaiCompatible";
import type { ChatModel } from "./types";

export type ByoKey = { baseUrl: string; apiKey: string; model?: string };

const PRIVACY = {
  groq: "Your question and the matching passages are sent to Groq to write the answer.",
  ollama: "Runs on this app's server. Nothing leaves the deployment.",
  "openai-compatible": "Sent to the provider whose API key you entered.",
  browser: "Runs in your browser. The answer is written on your device.",
} as const;

const ollamaInstalled = (installed: OllamaModel[], model: string) =>
  installed.some((m) => m.name === model || m.name === `${model}:latest`);

/** Models the current user may pick, with where their text goes. */
export function listModels(settings: Settings, config: Config, installed: OllamaModel[]): ModelInfo[] {
  const out: ModelInfo[] = [];
  for (const ref of settings.allowedChatModels) {
    const p = parseModelRef(ref);
    if (!p) continue;
    if (p.provider === "groq" && settings.providersEnabled.groq) {
      out.push({ ref, ...p, label: `${p.model} (Groq)`, privacy: PRIVACY.groq, available: Boolean(config.GROQ_API_KEY), note: config.GROQ_API_KEY ? undefined : "Server has no Groq key" });
    } else if (p.provider === "ollama" && settings.providersEnabled.ollama) {
      const ok = ollamaInstalled(installed, p.model);
      out.push({ ref, ...p, label: `${p.model} (server)`, privacy: PRIVACY.ollama, available: ok, note: ok ? undefined : "Not downloaded on the server yet" });
    }
  }
  if (settings.providersEnabled.openaiCompatible) {
    out.push({ ref: "openai-compatible:custom", provider: "openai-compatible", model: "custom", label: "Your own API key (OpenAI-compatible)", privacy: PRIVACY["openai-compatible"], available: true });
  }
  if (settings.providersEnabled.browser) {
    for (const b of BROWSER_MODELS) {
      out.push({ ref: `browser:${b.model}`, provider: "browser", model: b.model, label: b.label, privacy: PRIVACY.browser, available: true, note: "Needs WebGPU (recent Chrome/Edge)" });
    }
  }
  return out;
}

/** Resolves a server-side chat model, enforcing the admin allow-list. Browser models are client-side only. */
export function resolveChatModel(ref: string, settings: Settings, config: Config, byo?: ByoKey | null): ChatModel {
  const p = parseModelRef(ref);
  if (!p) throw new HttpError(400, "Unknown model");
  if (p.provider === "openai-compatible") {
    if (!settings.providersEnabled.openaiCompatible) throw new HttpError(403, "Custom API keys are disabled by the admin");
    if (!byo?.baseUrl || !byo.apiKey) throw new HttpError(400, "Add your API key and base URL in Settings");
    return createOpenAICompatibleModel({ ref, baseURL: byo.baseUrl, apiKey: byo.apiKey, model: byo.model || p.model });
  }
  if (p.provider === "browser") throw new HttpError(400, "Browser models run in the browser; use the prepare/complete endpoints");
  if (!settings.allowedChatModels.includes(ref) || !settings.providersEnabled[p.provider]) {
    throw new HttpError(403, "This model is not enabled by the admin");
  }
  if (p.provider === "groq") {
    if (!config.GROQ_API_KEY) throw new HttpError(503, "Groq is not configured on this server");
    const groq = (r: string, model: string) => createOpenAICompatibleModel({
      ref: r, baseURL: process.env.GROQ_BASE_URL ?? "https://api.groq.com/openai/v1", apiKey: config.GROQ_API_KEY, model, maxRetries: 2 });
    // Other allowed Groq models act as fallbacks when the chosen one hits its per-model rate limit.
    const others = settings.allowedChatModels.filter((r) => r !== ref && r.startsWith("groq:")).map((r) => groq(r, r.slice(5)));
    return withFallback([groq(ref, p.model), ...others]);
  }
  return createOpenAICompatibleModel({ ref, baseURL: `${config.OLLAMA_URL}/v1`, apiKey: "ollama", model: p.model });
}

/** Parses the x-byo-key header (JSON {baseUrl, apiKey, model?}). Never stored server-side. */
export function readByoKey(header: string | undefined): ByoKey | null {
  if (!header) return null;
  try {
    const v = JSON.parse(header);
    if (typeof v.baseUrl === "string" && typeof v.apiKey === "string" && /^https:\/\//.test(v.baseUrl)) return v;
  } catch { /* ignore */ }
  return null;
}
