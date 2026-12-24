import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import postgres from "postgres";
import { inject } from "vitest";
import { type AppDeps, buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import type { Config } from "../src/config.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { startNodesRuntime } from "../src/nodes/runtime.js";
import { syncBuiltinSpecies } from "../src/species/sync.js";

export type TestApp = { app: FastifyInstance; db: Db; cookie: string; photoDir: string; close(): Promise<void> };

const TEST_SECRET = "test-session-secret-0123456789abcdef";
export const TEST_PASSWORD = "test-password";

let passwordHash: Promise<string> | undefined;
const testPasswordHash = () => (passwordHash ??= hashPassword(TEST_PASSWORD));

function testConfig(
  databaseUrl: string,
  passwordHash: string,
  opts: { trustProxy?: boolean; webDist?: string } = {},
): Config {
  return {
    databaseUrl,
    port: 0,
    publicBaseUrl: "https://hydro.example.test",
    trustProxy: opts.trustProxy ?? false,
    sessionSecret: TEST_SECRET,
    passwordHash,
    photoDir: "/tmp/hydro-test-photos",
    backupDir: "/tmp/hydro-test-backups",
    restoreMaxBytes: 10 * 1024 ** 3,
    // The real files: a restore fills seed life from them, as the server does.
    speciesDir: SPECIES_DATA_DIR,
    docsDir: fileURLToPath(new URL("../../docs", import.meta.url)),
    webDist: opts.webDist,
    timezone: "UTC",
    releaseRepo: "example/rhizel",
    build: { version: "dev", commit: null, commits_since: 0 },
  };
}

/** The test broker (test/setup.ts); nodes reach it at a made-up LAN address. */
const TEST_MQTT = {
  get url() {
    return inject("mqttUrl");
  },
  get adminPassword() {
    return inject("mqttAdminPassword");
  },
  nodeHost: "192.0.2.10",
  nodePort: 1883,
};

export const SPECIES_DATA_DIR = fileURLToPath(new URL("../../data/species", import.meta.url));

/** Timelapse pictures stop on a nearly full disk, which the tests' own may be. */
export const ROOMY = { disk: async () => ({ free: 100 * 1024 ** 3, total: 200 * 1024 ** 3 }) };

/**
 * Fresh database per call (call it once per test file), with a logged-in session cookie.
 * `species: true` loads the built-in species.
 */
export async function makeTestApp(
  opts: {
    trustProxy?: boolean;
    webDist?: string;
    species?: boolean;
    nodes?: boolean;
    devClock?: boolean;
    devSimNodes?: boolean;
    cameras?: AppDeps["cameras"];
    cameraStorage?: AppDeps["cameraStorage"];
  } = {},
): Promise<TestApp> {
  const baseUrl = inject("pgUrl");
  const name = `t_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const { db, close: closeDb } = createDb(url.toString());
  await runMigrations(db);
  if (opts.species) await syncBuiltinSpecies(db, SPECIES_DATA_DIR);
  const photoDir = await mkdtemp(join(tmpdir(), "hydro-photos-"));
  // A real folder, so a daily backup started by a scheduler test succeeds instead of sending a failure notice.
  const backupDir = await mkdtemp(join(tmpdir(), "hydro-backups-"));
  const mqtt = opts.nodes ? TEST_MQTT : undefined;
  // Each app its own server client id: two clients with one id would keep disconnecting each other.
  const nodes = mqtt ? await startNodesRuntime(mqtt, `rhizel-server-${name}`) : null;
  const app = await buildApp(
    {
      ...testConfig(url.toString(), await testPasswordHash(), opts),
      photoDir,
      backupDir,
      mqtt,
      devClock: opts.devClock,
      ...(opts.devSimNodes && { devSimNodes: true }),
    },
    { db, nodes, cameras: opts.cameras, cameraStorage: { ...ROOMY, ...opts.cameraStorage } },
  );

  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { password: TEST_PASSWORD } });
  if (res.statusCode !== 204) throw new Error(`test login failed: ${res.statusCode} ${res.body}`);
  const cookie = String(res.headers["set-cookie"]).split(";")[0]!;

  return {
    app,
    db,
    cookie,
    photoDir,
    async close() {
      // A daily backup a scheduler test started in the background may still be writing into backupDir.
      for (let i = 0; i < 100 && app.backupLock.busy(); i++) await new Promise((r) => setTimeout(r, 50));
      await app.close();
      await nodes?.close();
      await closeDb();
      await rm(photoDir, { recursive: true, force: true });
      await rm(backupDir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
