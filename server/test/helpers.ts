import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import postgres from "postgres";
import { inject } from "vitest";
import { buildApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";

export type TestApp = { app: FastifyInstance; db: Db; close(): Promise<void> };

export const TEST_SECRET = "test-session-secret-0123456789abcdef";

export function testConfig(databaseUrl: string, opts: { trustProxy?: boolean; webDist?: string } = {}): Config {
  return {
    databaseUrl,
    port: 0,
    publicBaseUrl: "https://hydro.example.test",
    trustProxy: opts.trustProxy ?? false,
    sessionSecret: TEST_SECRET,
    passwordHash: "",
    photoDir: "/tmp/hydro-test-photos",
    speciesDir: "/nonexistent",
    webDist: opts.webDist,
    timezone: "UTC",
  };
}

/** Fresh database per call (call it once per test file). */
export async function makeTestApp(opts: { trustProxy?: boolean; webDist?: string } = {}): Promise<TestApp> {
  const baseUrl = inject("pgUrl");
  const name = `t_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const { db, close: closeDb } = createDb(url.toString());
  await runMigrations(db);
  const app = await buildApp(testConfig(url.toString(), opts), { db });

  return {
    app,
    db,
    async close() {
      await app.close();
      await closeDb();
    },
  };
}
