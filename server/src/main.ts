import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";

const config = loadConfig(process.env);
const { db, close } = createDb(config.databaseUrl);
await runMigrations(db);
const app = await buildApp(config, { db, logger: true });

const shutdown = async () => {
  await app.close();
  await close();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.port });
