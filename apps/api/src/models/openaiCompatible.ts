import OpenAI from "openai";
import type { ChatModel } from "./types";

/** Any OpenAI-compatible chat endpoint: Groq, Ollama (/v1), OpenAI, Together, LM Studio, … */
export function createOpenAICompatibleModel(opts: { ref: string; baseURL: string; apiKey: string; model: string; maxRetries?: number }): ChatModel {
  const client = new OpenAI({ baseURL: opts.baseURL, apiKey: opts.apiKey || "none", maxRetries: opts.maxRetries ?? 1, timeout: 120_000 });
  return {
    ref: opts.ref,
    async *stream(messages, so = {}) {
      const stream = await client.chat.completions.create(
        { model: opts.model, messages, stream: true, temperature: so.temperature ?? 0.1, max_tokens: so.maxTokens ?? 1024 },
        { signal: so.signal },
      );
      for await (const chunk of stream) {
        const t = chunk.choices[0]?.delta?.content;
        if (t) yield t;
      }
    },
  };
}

const isRateLimit = (e: unknown) => (e as { status?: number })?.status === 429;

/**
 * Tries each model in turn when one is rate-limited before it produced any text. Free tiers
 * limit tokens per minute per model, so a second model usually has headroom.
 */
export function withFallback(models: ChatModel[]): ChatModel {
  return {
    ref: models[0]!.ref,
    async *stream(messages, so = {}) {
      for (let i = 0; i < models.length; i++) {
        let started = false;
        try {
          for await (const t of models[i]!.stream(messages, so)) { started = true; yield t; }
          return;
        } catch (e) {
          if (started || !isRateLimit(e) || i === models.length - 1) throw e;
        }
      }
    },
  };
}
