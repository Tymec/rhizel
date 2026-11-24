import { initSeenVersion } from "./about/service.js";
import { buildApp } from "./app.js";
import { backfillTemplateRules } from "./care/rules.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { startScheduler } from "./notify/scheduler.js";
import { syncBuiltinSpecies } from "./species/sync.js";

const config = loadConfig(process.env);
const { db, close } = createDb(config.databaseUrl);
await runMigrations(db);
const synced = await syncBuiltinSpecies(db, config.speciesDir);
await backfillTemplateRules(db);
await initSeenVersion(db, config.build);
const app = await buildApp(config, { db, logger: true });
app.log.info({ species: synced }, "builtin species synced");

let stopScheduler = async () => {};
const shutdown = async () => {
  // Lets a digest in flight finish and be recorded, so it isn't sent again after the restart.
  await stopScheduler();
  await app.close();
  await close();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.port });
stopScheduler = startScheduler({ db, config, log: app.log, lock: app.backupLock });
