import { initSeenVersion } from "./about/service.js";
import { buildApp } from "./app.js";
import { backfillTemplateRules } from "./care/rules.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { type NodesUp, startNodes } from "./nodes/start.js";
import { createScheduler } from "./notify/scheduler.js";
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
let stopLights = () => {};
let stopping = false;
let retry: NodeJS.Timeout | undefined;
let nodes: NodesUp | undefined;
const shutdown = async () => {
  stopping = true;
  clearTimeout(retry);
  // Lets a digest in flight finish and be recorded, so it isn't sent again after the restart.
  stopLights();
  await stopScheduler();
  await app.close();
  await nodes?.stop();
  await close();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.port });
app.rules.start();
stopLights = app.lights.attach(app.bus, { db, config, getRuntime: () => app.nodes });
const scheduler = createScheduler({
  db,
  config,
  log: app.log,
  lock: app.backupLock,
  nodes: () => app.nodes,
  rules: () => app.rules,
});
stopScheduler = scheduler.stop;
if (app.devClock) {
  app.devClock.attach(scheduler.runAt);
  app.log.warn({ now: app.devClock.now().toISOString() }, "development clock on (RHIZEL_DEV_CLOCK)");
}

/** The broker (M2) is optional and may be down: the app runs without it and keeps trying every 30 s. */
async function connectNodes(): Promise<void> {
  if (!config.mqtt || stopping) return;
  try {
    nodes = await startNodes({ db, config, log: app.log, bus: app.bus, settle: () => app.rules.settled() });
  } catch (err) {
    app.log.warn({ err: String(err) }, "MQTT broker not reachable; retrying in 30 s");
    retry = setTimeout(() => void connectNodes(), 30_000);
    return;
  }
  app.nodes = nodes.runtime;
  app.log.info("MQTT broker connected");
  try {
    if ((await getSettings(db, config)).developer_mode) await app.sims.startAll();
  } catch (err) {
    app.log.warn({ err: String(err) }, "starting simulated nodes failed");
  }
}
void connectNodes();
