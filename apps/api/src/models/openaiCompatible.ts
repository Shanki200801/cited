import OpenAI from "openai";
import type { ChatModel } from "./types";

/** Any OpenAI-compatible chat endpoint: Groq, Ollama (/v1), OpenAI, Together, LM Studio, … */
export function createOpenAICompatibleModel(opts: { ref: string; baseURL: string; apiKey: string; model: string }): ChatModel {
  const client = new OpenAI({ baseURL: opts.baseURL, apiKey: opts.apiKey || "none", maxRetries: 1, timeout: 120_000 });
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
