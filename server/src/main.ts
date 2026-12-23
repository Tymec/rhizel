import { initSeenVersion } from "./about/service.js";
import { buildApp } from "./app.js";
import { backfillTemplateRules } from "./care/rules.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { startExternalIngest } from "./external/ingest.js";
import { type NodesUp, serverClientId, startNodes } from "./nodes/start.js";
import { createScheduler } from "./notify/scheduler.js";
import { getSettings, instanceId } from "./settings/service.js";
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
let retryExternal: NodeJS.Timeout | undefined;
/** Device broker logins against the broker, hourly (a broker file edited or restored by hand). */
const loginCheck = setInterval(() => void app.external.reconcileLogins(), 3_600_000);
loginCheck.unref();
let nodes: NodesUp | undefined;
const shutdown = async () => {
  stopping = true;
  clearTimeout(retry);
  clearTimeout(retryExternal);
  clearInterval(loginCheck);
  // Lets a digest in flight finish and be recorded, so it isn't sent again after the restart.
  stopLights();
  await stopScheduler();
  await app.close();
  // Values held by the external connection are stored before it goes (the database closes last).
  await app.external.ingest?.stop().catch(() => {});
  await nodes?.stop();
  await close();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: config.port });
app.rules.start();
app.external.limits.startSweeps();
stopLights = app.lights.attach(app.bus, { db, config, getRuntime: () => app.nodes });
const scheduler = createScheduler({
  db,
  config,
  log: app.log,
  lock: app.backupLock,
  nodes: () => app.nodes,
  rules: () => app.rules,
  timelapse: () => app.timelapse,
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
  await app.external.reconcileLogins();
  await connectExternal();
  try {
    if ((await getSettings(db, config)).developer_mode) await app.sims.startAll();
  } catch (err) {
    app.log.warn({ err: String(err) }, "starting simulated nodes failed");
  }
}
/**
 * External devices (MQ) on a second connection of the server's login, once the node one is up (it made the broker
 * roles). Kept out of startNodes on purpose: nothing node code reaches may import the external module (06
 * WS-DET-10). It reconnects by itself after a drop; a failed first connect is tried again with the nodes' retry.
 */
async function connectExternal(): Promise<void> {
  if (!config.mqtt || stopping || app.external.ingest) return;
  try {
    app.external.ingest = await startExternalIngest({
      db,
      url: config.mqtt.url,
      password: config.mqtt.adminPassword,
      clientId: `${serverClientId(await instanceId(db))}-ext`,
      bus: app.bus,
      log: app.log,
    });
    app.log.info({ devices: app.external.ingest.topics().length }, "external devices connected");
  } catch (err) {
    app.log.warn({ err: String(err) }, "external devices: broker connection failed; retrying in 30 s");
    retryExternal = setTimeout(() => void connectExternal(), 30_000);
  }
}
void connectNodes();
