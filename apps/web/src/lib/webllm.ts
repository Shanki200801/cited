"use client";
// In-browser generation with WebLLM (WebGPU). Loaded lazily so it never weighs on other pages.
import type { MLCEngineInterface } from "@mlc-ai/web-llm";

let engine: MLCEngineInterface | null = null;
let loadedModel: string | null = null;

export function hasWebGPU(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}

export async function isCached(model: string): Promise<boolean> {
  const webllm = await import("@mlc-ai/web-llm");
  try { return await webllm.hasModelInCache(model); } catch { return false; }
}

export async function loadModel(model: string, onProgress: (p: { progress: number; text: string }) => void): Promise<void> {
  if (engine && loadedModel === model) return;
  const webllm = await import("@mlc-ai/web-llm");
  if (engine) await engine.unload();
  engine = await webllm.CreateMLCEngine(model, { initProgressCallback: (r) => onProgress({ progress: r.progress, text: r.text }) });
  loadedModel = model;
}

export async function deleteModel(model: string): Promise<void> {
  const webllm = await import("@mlc-ai/web-llm");
  if (loadedModel === model && engine) { await engine.unload(); engine = null; loadedModel = null; }
  await webllm.deleteModelAllInfoInCache(model);
}

export async function* generate(
  model: string,
  messages: { role: "system" | "user" | "assistant"; content: string }[],
  onProgress: (p: { progress: number; text: string }) => void,
): AsyncGenerator<string> {
  await loadModel(model, onProgress);
  const stream = await engine!.chat.completions.create({ messages, stream: true, temperature: 0.1, max_tokens: 800 });
  for await (const chunk of stream) {
    const t = chunk.choices[0]?.delta?.content;
    if (t) yield t;
  }
}
