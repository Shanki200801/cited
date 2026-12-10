import { describe, expect, it } from "vitest";
import { createFakeEmbedder } from "../src/embed/fake";
import { createTransformersEmbedder } from "../src/embed/transformers";
import { cosine } from "../src/embed/types";

describe("fake embedder", () => {
  it("is deterministic and word-overlap sensitive", async () => {
    const e = createFakeEmbedder();
    const [a, b, c] = await e.embedDocuments(["annual leave days", "leave days per year", "volcano eruption"]);
    expect(a).toHaveLength(384);
    expect(cosine(a!, b!)).toBeGreaterThan(cosine(a!, c!));
    expect(await e.embedQuery("annual leave days")).toEqual(a);
  });
});

describe.skipIf(process.env.SKIP_SLOW === "1")("transformers embedder (real model)", () => {
  it("384-d, semantically sensible", async () => {
    const e = createTransformersEmbedder("Xenova/bge-small-en-v1.5", process.env.MODELS_DIR ?? "./.models");
    const q = await e.embedQuery("refund policy");
    const [good, bad] = await e.embedDocuments(["How to get your money back after a purchase", "Volcano eruption in Iceland"]);
    expect(q).toHaveLength(384);
    expect(cosine(q, good!)).toBeGreaterThan(cosine(q, bad!));
  }, 180_000);
});
