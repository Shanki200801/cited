// Downloads the embedding model into MODELS_DIR at image build time, so the first upload isn't slow.
import { createTransformersEmbedder } from "./transformers";
import { ALLOWED_EMBEDDERS } from "./types";

const e = createTransformersEmbedder(ALLOWED_EMBEDDERS[0], process.env.MODELS_DIR ?? "./.models");
const v = await e.embedQuery("warm up");
console.log(`embedder ${e.id} ready (${v.length} dims)`);
