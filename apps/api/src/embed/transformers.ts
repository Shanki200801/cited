import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { EMBED_DIM, type Embedder, type EmbedderId } from "./types";

const PREFIX: Record<string, { query: string; passage: string }> = {
  "Xenova/bge-small-en-v1.5": { query: "Represent this sentence for searching relevant passages: ", passage: "" },
  "Xenova/multilingual-e5-small": { query: "query: ", passage: "passage: " },
  "Xenova/all-MiniLM-L6-v2": { query: "", passage: "" },
};

const BATCH = 32;

/** Server-side embeddings via transformers.js (ONNX, CPU). Model downloads once into MODELS_DIR. */
export function createTransformersEmbedder(modelId: Exclude<EmbedderId, "fake">, modelsDir: string): Embedder {
  env.cacheDir = modelsDir;
  let extractor: Promise<FeatureExtractionPipeline> | null = null;
  const load = () => (extractor ??= pipeline("feature-extraction", modelId, { dtype: "q8" }) as Promise<FeatureExtractionPipeline>);
  const prefix = PREFIX[modelId] ?? { query: "", passage: "" };

  const run = async (texts: string[]): Promise<number[][]> => {
    const ex = await load();
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const t = await ex(texts.slice(i, i + BATCH), { pooling: modelId.includes("bge") ? "cls" : "mean", normalize: true });
      out.push(...(t.tolist() as number[][]));
    }
    return out;
  };

  return {
    id: modelId,
    dim: EMBED_DIM,
    embedDocuments: (texts) => run(texts.map((t) => prefix.passage + t)),
    embedQuery: async (text) => (await run([prefix.query + text]))[0]!,
  };
}
