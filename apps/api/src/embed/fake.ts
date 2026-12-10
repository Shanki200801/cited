import { createHash } from "node:crypto";
import { EMBED_DIM, type Embedder } from "./types";

/**
 * Deterministic bag-of-words embedder for tests: each lowercase word hashes to a few
 * dimensions, so texts sharing words are similar and unrelated texts are not.
 */
export function createFakeEmbedder(): Embedder {
  const embed = (text: string): number[] => {
    const v = new Array<number>(EMBED_DIM).fill(0);
    for (const w of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
      const h = createHash("md5").update(w).digest();
      for (let k = 0; k < 3; k++) v[h.readUInt16BE(k * 2) % EMBED_DIM]! += 1;
    }
    const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / n);
  };
  return {
    id: "fake",
    dim: EMBED_DIM,
    embedDocuments: async (texts) => texts.map(embed),
    embedQuery: async (t) => embed(t),
  };
}
