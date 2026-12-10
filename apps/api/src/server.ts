import { createApp } from "./app";
import { config } from "./config";
import { createPool } from "./db/pool";
import { migrate } from "./db/migrate";
import { logger } from "./logger";

const db = createPool();
await migrate(db);
const app = createApp({ db, config });
app.listen(config.PORT, () => logger.info({ port: config.PORT }, "api listening"));
