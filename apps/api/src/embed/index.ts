import type { Config } from "../config";
import { createFakeEmbedder } from "./fake";
import { createTransformersEmbedder } from "./transformers";
import { ALLOWED_EMBEDDERS, type Embedder } from "./types";

export * from "./types";

export function createEmbedder(config: Config, modelId: string = ALLOWED_EMBEDDERS[0]): Embedder {
  if (config.EMBEDDER === "fake") return createFakeEmbedder();
  if (!(ALLOWED_EMBEDDERS as readonly string[]).includes(modelId)) throw new Error(`embedder not allowed: ${modelId}`);
  return createTransformersEmbedder(modelId as (typeof ALLOWED_EMBEDDERS)[number], config.MODELS_DIR);
}
