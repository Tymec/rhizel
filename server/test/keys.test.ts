import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { accessKey, activity } from "../src/db/schema.js";
import { authenticateKey, createKey } from "../src/keys/service.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

const api = (method: "GET" | "POST", url: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie: t.cookie }, ...(payload && { payload }) });
const create = async (name: string) => {
  const res = await api("POST", "/api/keys", { name });
  expect(res.statusCode).toBe(201);
  return res.json();
};

describe("access keys", () => {
  it("shows the key once and stores only its hash", async () => {
    const k = await create("Claude Code");
    expect(k.token).toMatch(/^rz_[A-Za-z0-9_-]{43}$/);
    expect(k.prefix).toBe(k.token.slice(3, 11));
    expect(k).toMatchObject({ name: "Claude Code", scopes: ["mcp"], last_used_at: null, revoked_at: null });

    const [row] = await t.db.select().from(accessKey).where(eq(accessKey.id, k.id));
    expect(row!.hash).toBe(createHash("sha256").update(k.token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(k.token);

    const list = await api("GET", "/api/keys");
    expect(list.body).not.toContain(k.token);
    expect(list.body).not.toContain(row!.hash);
    expect(list.json().find((x: { id: string }) => x.id === k.id)).not.toHaveProperty("token");

    const logs = await t.db.select().from(activity).where(eq(activity.targetId, k.id));
    expect(logs.map((l) => l.action)).toEqual(["key.create"]);
    expect(logs[0]!.data).toEqual({ prefix: k.prefix, scopes: ["mcp"] });
    expect(JSON.stringify(logs)).not.toContain(k.token);
  });

  it("names are unique among active keys; revoking frees the name", async () => {
    const k = await create("Laptop");
    expect((await api("POST", "/api/keys", { name: "laptop" })).statusCode).toBe(409);
    const rev = await api("POST", `/api/keys/${k.id}/revoke`);
    expect(rev.statusCode).toBe(200);
    expect(rev.json().revoked_at).not.toBeNull();
    const again = await create("Laptop");
    const list = (await api("GET", "/api/keys")).json() as { id: string; revoked_at: string | null }[];
    expect(list.map((x) => x.id)).toEqual(expect.arrayContaining([k.id, again.id]));
    // active first
    const firstRevoked = list.findIndex((x) => x.revoked_at !== null);
    expect(list.slice(firstRevoked).every((x) => x.revoked_at !== null)).toBe(true);
  });

  it("revoking twice logs once; unknown key is 404", async () => {
    const k = await create("Twice");
    await api("POST", `/api/keys/${k.id}/revoke`);
    expect((await api("POST", `/api/keys/${k.id}/revoke`)).statusCode).toBe(200);
    const logs = await t.db.select().from(activity).where(eq(activity.targetId, k.id));
    expect(logs.map((l) => l.action).sort()).toEqual(["key.create", "key.revoke"]);
    expect((await api("POST", "/api/keys/00000000-0000-4000-8000-000000000000/revoke")).statusCode).toBe(404);
  });

  it("rejects scopes that come later", async () => {
    for (const scopes of [["api"], ["plugin"]])
      expect((await api("POST", "/api/keys", { name: "x", scopes })).statusCode).toBe(400);
  });

  it("needs a login", async () => {
    expect((await t.app.inject({ method: "GET", url: "/api/keys" })).statusCode).toBe(401);
  });
});

describe("authenticateKey", () => {
  it("accepts a live key with the scope, throttles last_used_at, refuses after revoke", async () => {
    const k = await create("Auth");
    const t0 = new Date("2030-01-01T10:00:00Z");
    expect(await authenticateKey(t.db, k.token, "mcp", t0)).toEqual({ id: k.id, name: "Auth", scopes: ["mcp"] });
    const used = async () =>
      (await t.db.select().from(accessKey).where(eq(accessKey.id, k.id)))[0]!.lastUsedAt?.toISOString();
    expect(await used()).toBe(t0.toISOString());
    await authenticateKey(t.db, k.token, "mcp", new Date(t0.getTime() + 30_000));
    expect(await used()).toBe(t0.toISOString());
    const t2 = new Date(t0.getTime() + 61_000);
    await authenticateKey(t.db, k.token, "mcp", t2);
    expect(await used()).toBe(t2.toISOString());

    expect(await authenticateKey(t.db, k.token, "api")).toBeNull();
    expect(await authenticateKey(t.db, "rz_nope", "mcp")).toBeNull();
    expect(await authenticateKey(t.db, k.token.slice(3), "mcp")).toBeNull();
    await api("POST", `/api/keys/${k.id}/revoke`);
    expect(await authenticateKey(t.db, k.token, "mcp")).toBeNull();
  });
});

describe("two creates with one name at once", () => {
  it("the loser gets a 409, not a 500", async () => {
    // A inserts and holds its transaction open; B's pre-check can't see A's row, so B's INSERT waits on the index.
    let inserted!: () => void;
    let release!: () => void;
    const didInsert = new Promise<void>((r) => (inserted = r));
    const gate = new Promise<void>((r) => (release = r));
    const a = withActor(USER, () =>
      t.db.transaction(async (tx) => {
        await createKey(tx, { name: "Race", scopes: ["mcp"] });
        inserted();
        await gate;
      }),
    );
    await didInsert;
    const b = api("POST", "/api/keys", { name: "race" });
    for (let i = 0; i < 100; i++) {
      const rows = await t.db.execute(
        sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'insert into "access_key"%'`,
      );
      if (rows.length > 0) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    release();
    await a;
    const res = await b;
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("There's already a key called “race”");
  });
});

describe("export", () => {
  it("never includes keys or their hashes", async () => {
    const k = await create("Export");
    const [row] = await t.db.select().from(accessKey).where(eq(accessKey.id, k.id));
    const res = await api("GET", "/api/export.json");
    expect(Object.keys(res.json().tables)).not.toContain("access_keys");
    expect(res.body).not.toContain(row!.hash);
    expect(res.body).not.toContain(k.token);
  });
});
