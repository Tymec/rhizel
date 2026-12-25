import { hkdfSync } from "node:crypto";
import secureSession from "@fastify/secure-session";
import type { LiveEvent } from "@rhizel/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { aboutRoutes } from "./about/routes.js";
import { registerActorHook } from "./activity/context.js";
import { activityRoutes } from "./activity/routes.js";
import { guardApiRoutes } from "./auth/guard.js";
import { authRoutes } from "./auth/routes.js";
import { AuthState } from "./auth/state.js";
import { type BackupLock, BUSY_MESSAGE, createBackupLock } from "./backup/lock.js";
import { backupRoutes } from "./backup/routes.js";
import { homeNet } from "./cameras/address.js";
import { cameraRoutes } from "./cameras/routes.js";
import { type CameraOptions, Cameras } from "./cameras/service.js";
import { countStills, deleteStills } from "./cameras/stills.js";
import type { StorageDeps } from "./cameras/storage.js";
import { Timelapse } from "./cameras/timelapse.js";
import { deviceSoilHook, potHooks } from "./care/potTasks.js";
import { careRoutes } from "./care/routes.js";
import { sensorHooks } from "./care/sensorTasks.js";
import { clockNow, useClock } from "./clock.js";
import type { Config } from "./config.js";
import { costsRoutes } from "./costs/routes.js";
import type { Db } from "./db/client.js";
import { DevClock, devClockGuard, devClockRoutes } from "./dev/clock.js";
import { envRoutes } from "./env/routes.js";
import { HttpError, registerErrorHandling } from "./errors.js";
import { EventBus } from "./events/bus.js";
import { eventsRoutes } from "./events/routes.js";
import { exportRoutes } from "./export/routes.js";
import type { ExternalIngest } from "./external/ingest.js";
import { ExtLimits } from "./external/limits.js";
import { reconcileLogins } from "./external/logins.js";
import { registerExternal } from "./external/register.js";
import { externalRoutes } from "./external/routes.js";
import { ExtSoil } from "./external/soil.js";
import { feedbackRoutes } from "./feedback/routes.js";
import { registerCameraHook } from "./gear/cameraHooks.js";
import { gearRoutes } from "./gear/routes.js";
import { guideRoutes } from "./guides/routes.js";
import { keyRoutes } from "./keys/routes.js";
import { createPhotoTickets, type PhotoTickets } from "./mcp/photoTickets.js";
import { photoUploadRoutes } from "./mcp/photoUpload.js";
import { mcpRoutes } from "./mcp/routes.js";
import { createSessionStore, type SessionStore } from "./mcp/sessions.js";
import { LightSync } from "./nodes/light.js";
import { nodeRoutes } from "./nodes/routes.js";
import type { NodesRuntime } from "./nodes/runtime.js";
import { templateRoutes } from "./nodes/templateRoutes.js";
import { notifyAlert, notifySensorTask } from "./notify/alerts.js";
import { notifyRoutes } from "./notify/routes.js";
import { photoRoutes } from "./photos/routes.js";
import { placesRoutes } from "./places/routes.js";
import { plantRoutes } from "./plants/routes.js";
import { propagationRoutes } from "./propagation/routes.js";
import { RulesEngine } from "./rules/engine.js";
import { rulesRoutes } from "./rules/routes.js";
import { safetyRoutes } from "./safety/routes.js";
import { settingsRoutes } from "./settings/routes.js";
import { simRoutes } from "./sim/routes.js";
import { SimRunner } from "./sim/runner.js";
import { speciesRoutes } from "./species/routes.js";
import { registerStatic } from "./static.js";
import { welcomeRoutes } from "./welcome/routes.js";
import { wishRoutes } from "./wishes/routes.js";

declare module "fastify" {
  interface FastifyInstance {
    config: Config;
    db: Db;
    /** The login password now in force, and which session cookies still count. */
    auth: AuthState;
    /** "METHOD /url" of every route that changes data; the activity coverage test checks each one. */
    writeRoutes: string[];
    /** Open MCP sessions; revoking a key closes its own. */
    mcpSessions: SessionStore;
    /** add_photo's one-time upload links; revoking a key drops its own. */
    photoTickets: PhotoTickets;
    /** One backup or restore at a time; the scheduler shares it. */
    backupLock: BackupLock;
    /** The broker connection and node logins (M2); null without MQTT_URL. */
    nodes: NodesRuntime | null;
    /** Simulated nodes (developer mode, M2); they run only while there's a broker. */
    sims: SimRunner;
    /** Node values, connections and live app events (M5a). */
    bus: EventBus;
    /** The sensor check: alerts and sensor tasks from node values (M5a); main.ts starts it. */
    rules: RulesEngine;
    /** Status light attention sync (M5b). */
    lights: LightSync;
    /** Cameras' pictures and connections: for looking and saving only, never read by alerts, rules or safety. */
    cameras: Cameras;
    /** Their timelapses; main.ts gives them to the scheduler. */
    timelapse: Timelapse;
    /** The development clock (RHIZEL_DEV_CLOCK=1), null when off; main.ts attaches the scheduler to it. */
    devClock: DevClock | null;
    /**
     * External MQTT devices (MQ): their limit check, and their own broker connection once main.ts has started it
     * (null without MQTT_URL or while the broker is away). Never a safety input (06 WS-DET-10).
     */
    external: {
      limits: ExtLimits;
      /** A soil pot's device soil moisture into its watering task (care only). */
      soil: ExtSoil;
      ingest: ExternalIngest | null;
      /** Device broker logins vs the broker (after connecting, hourly, after a restore); never throws. */
      reconcileLogins(): Promise<void>;
    };
  }
}

/** Writes a running restore doesn't refuse. */
const NO_RESTORE_WAIT = new Set(["/api/restore", "/api/auth/login", "/api/auth/logout"]);

const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/** The URL as logged: an add_photo upload link's token is a credential, so it's cut. */
export const logUrl = (url: string) => url.replace(/^\/mcp\/photos\/[^/?#]+/, "/mcp/photos/…");
/** Fastify's own request fields, with the URL through logUrl. */
export const logRequest = (req: {
  method: string;
  url: string;
  host?: string;
  ip?: string;
  socket?: { remotePort?: number };
}) => ({
  method: req.method,
  url: logUrl(req.url),
  host: req.host,
  remoteAddress: req.ip,
  remotePort: req.socket?.remotePort,
});

/** 32-byte libsodium key derived from SESSION_SECRET. */
const sessionKey = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "rhizel", "session-cookie", 32));

export type AppDeps = {
  db: Db;
  logger?: boolean;
  nodes?: NodesRuntime | null;
  bus?: EventBus;
  /** How cameras are reached: home-network addresses only, unless a test brings its own camera and clock. */
  cameras?: Partial<CameraOptions>;
  /** The photos disk and the full notice of their timelapses: the real ones, unless a test brings its own. */
  cameraStorage?: Pick<StorageDeps, "disk" | "notify">;
};

export async function buildApp(config: Config, deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    // Trust exactly one hop, the proxy itself (deploy/README: it is the only way in). req.ip is then the
    // address the proxy appended to X-Forwarded-For, never one the client made up (the login limit keys on it).
    trustProxy: config.trustProxy ? (_addr: string, hop: number) => hop === 0 : false,
    // The request log keeps the method and path, never a one-time photo upload token.
    logger: deps.logger ? { serializers: { req: logRequest } } : false,
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate("config", config);
  // Before anything reads the time: the rules engine notes when it started.
  const devClock = config.devClock ? new DevClock() : null;
  app.decorate("devClock", devClock);
  if (devClock) {
    const restore = useClock(devClock);
    app.addHook("onClose", async () => restore());
  }
  app.decorate("db", deps.db);
  app.decorate("auth", await AuthState.load(deps.db, config.passwordHash));
  const writeRoutes: string[] = [];
  app.decorate("writeRoutes", writeRoutes);
  app.decorate("mcpSessions", createSessionStore());
  app.decorate("photoTickets", createPhotoTickets());
  app.decorate("backupLock", createBackupLock());
  devClock?.guardWith(devClockGuard(deps.db, app.backupLock));
  app.decorate("nodes", deps.nodes ?? null);
  app.decorate("bus", deps.bus ?? new EventBus((err) => app.log.warn({ err: String(err) }, "event listener failed")));
  app.decorate("sims", new SimRunner(deps.db, () => app.nodes, app.log));
  /** Live events from the sensor and pot tasks; an opened task also notifies. */
  const sensorEmit = (event: LiveEvent) => {
    app.bus.emit({ type: "live", event });
    if (event.type === "task" && event.change === "opened")
      void notifySensorTask(deps.db, config, event.id, clockNow()).catch((err) =>
        app.log.warn({ err: String(err) }, "sensor task notification failed"),
      );
  };
  app.decorate(
    "rules",
    new RulesEngine({
      db: deps.db,
      config,
      bus: app.bus,
      log: app.log,
      notify: (a, change) => notifyAlert(deps.db, config, a, change, clockNow()),
      ...sensorHooks(deps.db, config, sensorEmit),
      ...potHooks(deps.db, config, sensorEmit),
    }),
  );
  app.addHook("onClose", async () => app.rules.stop());
  registerExternal();
  app.decorate("external", {
    limits: new ExtLimits({
      db: deps.db,
      bus: app.bus,
      log: app.log,
      notify: (a, change) => notifyAlert(deps.db, config, a, change, clockNow()),
    }),
    soil: new ExtSoil({ db: deps.db, bus: app.bus, log: app.log, onSoil: deviceSoilHook(deps.db, config, sensorEmit) }),
    ingest: null,
    async reconcileLogins() {
      if (!app.nodes?.client.connected) return;
      try {
        const r = await reconcileLogins(deps.db, app.nodes.broker);
        if (r.missing.length || r.heldElsewhere.length || r.deleted.length || r.synced.length)
          app.log.info(r, "external device logins reconciled");
      } catch (err) {
        app.log.warn({ err: String(err) }, "reconciling external device logins failed");
      }
    },
  });
  app.external.limits.listen();
  app.external.soil.listen();
  app.addHook("onClose", async () => {
    app.external.limits.stop();
    app.external.soil.stop();
    await app.external.limits.settled();
    await app.external.soil.settled();
  });
  app.decorate("lights", new LightSync());
  app.decorate("cameras", new Cameras(deps.db, config.photoDir, { net: homeNet, ...deps.cameras }));
  app.decorate(
    "timelapse",
    new Timelapse({ db: deps.db, config, cameras: app.cameras, lock: app.backupLock, ...deps.cameraStorage }),
  );
  registerCameraHook({
    infos: (ex, ids) => app.cameras.infos(ex, ids),
    forget: (id) => app.cameras.forget(id),
    countStills,
    // A backup being made reads the files: the timelapse's sweep removes them after it.
    deleteStills: async (tx, id) => {
      const files = await deleteStills(tx, id);
      return app.backupLock.busy() ? [] : files;
    },
  });
  app.addHook("onClose", async () => app.sims.close());
  app.addHook("onRoute", (r) => {
    for (const m of [r.method].flat())
      if (["POST", "PUT", "PATCH", "DELETE"].includes(m)) writeRoutes.push(`${m} ${r.url}`);
  });
  registerErrorHandling(app);
  // A restore rewrites every table: other changes wait until it's done (design: backup & restore). Reads go on,
  // except while an older backup's schema is replayed: its table locks make them wait for the commit.
  // Writes in flight are counted, so a restore starts only after they finish. Logging in and out writes no rows; a
  // new password does, so it waits like any other change (replaying an older backup would drop it).
  const writeDone = new WeakMap<object, () => void>();
  app.addHook("onRequest", async (req) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return;
    const path = req.url.split("?")[0]!;
    if (NO_RESTORE_WAIT.has(path)) return;
    if (app.backupLock.busy() === "restore") throw new HttpError(503, "busy", BUSY_MESSAGE.restore);
    writeDone.set(req, app.backupLock.enterWrite());
  });
  const finishWrite = async (req: object) => {
    writeDone.get(req)?.();
    writeDone.delete(req);
  };
  app.addHook("onResponse", finishWrite);
  app.addHook("onRequestAbort", finishWrite);

  await app.register(secureSession, {
    key: sessionKey(config.sessionSecret),
    expiry: SESSION_MAX_AGE_S,
    cookie: {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      // "auto": Secure when the request is HTTPS, as seen through trustProxy.
      secure: "auto",
      maxAge: SESSION_MAX_AGE_S,
    },
  });
  guardApiRoutes(app);
  registerActorHook(app, (req) => app.auth.valid(req.session));

  // The broker is optional: its state is reported, never a failed check (deploys verify this route).
  app.get("/api/health", async () => ({
    ok: true,
    mqtt: !app.nodes ? "off" : app.nodes.client.connected ? "connected" : "down",
    external: !config.mqtt ? "off" : app.external.ingest?.client.connected ? "connected" : "down",
  }));
  app.get("/api/version", async () => config.build);
  await app.register(authRoutes);
  await app.register(speciesRoutes);
  await app.register(placesRoutes);
  await app.register(propagationRoutes);
  await app.register(plantRoutes);
  await app.register(photoRoutes);
  await app.register(settingsRoutes);
  await app.register(welcomeRoutes);
  await app.register(aboutRoutes);
  await app.register(notifyRoutes);
  await app.register(exportRoutes);
  await app.register(backupRoutes);
  await app.register(careRoutes);
  await app.register(activityRoutes);
  await app.register(keyRoutes);
  await app.register(nodeRoutes);
  await app.register(templateRoutes);
  await app.register(simRoutes);
  if (devClock) await app.register(devClockRoutes(devClock));
  await app.register(feedbackRoutes);
  await app.register(mcpRoutes);
  await app.register(wishRoutes);
  await app.register(guideRoutes);
  await app.register(gearRoutes);
  await app.register(cameraRoutes);
  await app.register(envRoutes);
  await app.register(externalRoutes);
  await app.register(costsRoutes);
  await app.register(photoUploadRoutes);
  await app.register(rulesRoutes);
  await app.register(safetyRoutes);
  await app.register(eventsRoutes);
  if (config.webDist) await registerStatic(app, config.webDist);

  await app.ready();
  return app;
}
