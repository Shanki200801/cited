import { createApp } from "./app";
import { config } from "./config";
import { createPool } from "./db/pool";
import { migrate } from "./db/migrate";
import { createEmbedder } from "./embed";
import { createParserClient } from "./ingest/parserClient";
import { createOllamaAdmin } from "./models/ollamaAdmin";
import { startWorker } from "./ingest/worker";
import { logger } from "./logger";

const db = createPool();
await migrate(db);
const deps = { db, config, parser: createParserClient(config.PARSER_URL), embedder: createEmbedder(config), ollama: createOllamaAdmin(config.OLLAMA_URL) };
const app = createApp(deps);
if (config.WORKER === "on") startWorker(deps);
app.listen(config.PORT, () => logger.info({ port: config.PORT }, "api listening"));
