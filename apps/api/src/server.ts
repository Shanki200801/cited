import { createApp } from "./app";
import { config } from "./config";
import { createPool } from "./db/pool";
import { migrate } from "./db/migrate";
import { createEmbedder } from "./embed";
import { createParserClient } from "./ingest/parserClient";
import { createOllamaAdmin } from "./models/ollamaAdmin";
import { startWorker } from "./ingest/worker";
import { logger } from "./logger";
import { createDriveClient } from "./sources/driveClient";
import { createGdrive } from "./sources/gdrive";

const db = createPool();
await migrate(db);
const deps = { db, config, parser: createParserClient(config.PARSER_URL), embedder: createEmbedder(config), ollama: createOllamaAdmin(config.OLLAMA_URL) };
const gdrive = createGdrive({
  db, config,
  serviceClient: config.GOOGLE_SERVICE_ACCOUNT_JSON ? createDriveClient({ serviceAccountJson: config.GOOGLE_SERVICE_ACCOUNT_JSON }) : null,
  userClient: (accessToken) => createDriveClient({ accessToken }),
});
const app = createApp({ ...deps, gdrive });
if (config.WORKER === "on") startWorker(deps);
app.listen(config.PORT, () => logger.info({ port: config.PORT }, "api listening"));
