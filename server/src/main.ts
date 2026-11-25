import { initSeenVersion } from "./about/service.js";
import { buildApp } from "./app.js";
import { backfillTemplateRules } from "./care/rules.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { type Ingest, startIngest } from "./ingest/client.js";
import { type NodesRuntime, startNodesRuntime } from "./nodes/runtime.js";
import { startScheduler } from "./notify/scheduler.js";
import { getSettings } from "./settings/service.js";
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
let stopping = false;
let retry: NodeJS.Timeout | undefined;
let ingest: Ingest | undefined;
const shutdown = async () => {
  stopping = true;
  clearTimeout(retry);
  // Lets a digest in flight finish and be recorded, so it isn't sent again after the restart.
  await stopScheduler();
  await app.close();
  await ingest?.stop().catch(() => {});
  await app.nodes?.close().catch(() => {});
  await close();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.port });
stopScheduler = startScheduler({ db, config, log: app.log, lock: app.backupLock, nodes: () => app.nodes });

/** The broker (M2) is optional and may be down: the app runs without it and keeps trying every 30 s. */
async function connectNodes(): Promise<void> {
  if (!config.mqtt || stopping) return;
  let rt: NodesRuntime;
  try {
    rt = await startNodesRuntime(config.mqtt);
  } catch (err) {
    app.log.warn({ err: String(err) }, "MQTT broker not reachable; retrying in 30 s");
    retry = setTimeout(connectNodes, 30_000);
    return;
  }
  app.nodes = rt;
  ingest = await startIngest(db, rt, app.log);
  if ((await getSettings(db, config)).developer_mode) await app.sims.startAll();
  app.log.info("MQTT broker connected");
}
void connectNodes();
