export const EMBED_DIM = 384;

export const ALLOWED_EMBEDDERS = [
  "Xenova/bge-small-en-v1.5",
  "Xenova/multilingual-e5-small",
  "Xenova/all-MiniLM-L6-v2",
] as const;
export type EmbedderId = (typeof ALLOWED_EMBEDDERS)[number] | "fake";

export interface Embedder {
  id: EmbedderId;
  dim: typeof EMBED_DIM;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}
