import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { CODE_TRIES, createRecoveryCode, newCode, normaliseCode } from "../src/auth/recovery.js";
import { AuthState } from "../src/auth/state.js";
import { writeBackup } from "../src/backup/archive.js";
import { restoreBackup } from "../src/backup/restore.js";
import { migrationJournal } from "../src/db/migrate.js";
import { activity, setting } from "../src/db/schema.js";
import { sink, writeTarGz } from "./backupHelpers.js";
import { makeTestApp, TEST_PASSWORD, type TestApp } from "./helpers.js";
import { makeKey } from "./mcpClient.js";

type Res = { statusCode: number; headers: Record<string, unknown> };
const cookieOf = (res: Res) => String(res.headers["set-cookie"]).split(";")[0]!;

/** The auth calls of one app. Each comes from its own address unless given one, so tests don't share a rate limit. */
function client(app: () => TestApp) {
  let n = 0;
  const from = (ip?: string) => ({ "x-forwarded-for": ip ?? `198.51.100.${++n}` });
  const post = (url: string, payload: object, headers: Record<string, string>) =>
    app().app.inject({ method: "POST", url, payload, headers });
  const login = (password: string, ip?: string) => post("/api/auth/login", { password }, from(ip));
  return {
    login,
    change: (cookie: string, current: string, password: string, ip?: string) =>
      post("/api/auth/password", { current, password }, { ...from(ip), cookie }),
    recover: (code: string, password: string, ip?: string) => post("/api/auth/recover", { code, password }, from(ip)),
    /** A fresh session. */
    async session(password: string) {
      const res = await login(password);
      expect(res.statusCode).toBe(204);
      return cookieOf(res);
    },
    async me(cookie: string) {
      return (await app().app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).statusCode;
    },
  };
}

const secretRows = (t: TestApp) =>
  t.db
    .select()
    .from(setting)
    .where(inArray(setting.key, ["auth_password", "auth_recovery"]));
const storedHash = async (t: TestApp) =>
  ((await secretRows(t)).find((r) => r.key === "auth_password")!.value as { hash: string }).hash;
const codeRow = async (t: TestApp) =>
  (await secretRows(t)).find((r) => r.key === "auth_recovery")?.value as
    | { code_hash: string; tries: number }
    | undefined;
const logged = async (t: TestApp, action: string) => t.db.select().from(activity).where(eq(activity.action, action));

/** A well-formed code that isn't `code`. */
const wrongCode = (code: string) => {
  for (;;) {
    const other = newCode();
    if (other !== code) return other;
  }
};

describe("changing the password", () => {
  let t: TestApp;
  const c = client(() => t);
  beforeAll(async () => {
    t = await makeTestApp({ trustProxy: true });
  });
  afterAll(() => t?.close());

  it("needs a session, not an assistant key", async () => {
    expect((await c.change("", TEST_PASSWORD, "a new password")).statusCode).toBe(401);
    const key = await makeKey(t);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/password",
      headers: { authorization: `Bearer ${key.token}` },
      payload: { current: TEST_PASSWORD, password: "a new password" },
    });
    expect(res.statusCode).toBe(401);
    expect(await secretRows(t)).toEqual([]);
  });

  it("refuses a wrong current password, and the session stays", async () => {
    const res = await c.change(t.cookie, "wrong", "a new password");
    // Not 401: the app takes that for a lost session.
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("forbidden");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(await c.me(t.cookie)).toBe(200);
    expect(await secretRows(t)).toEqual([]);
  });

  it("refuses fewer than 8 characters", async () => {
    const res = await c.change(t.cookie, TEST_PASSWORD, "1234567");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
    expect(await secretRows(t)).toEqual([]);
  });

  it("logs every other session out, keeps this one and shuts out the first password", async () => {
    const other = await c.session(TEST_PASSWORD);
    // As made before cookies had a session number.
    const old = `session=${encodeURIComponent(t.app.encodeSecureSession(t.app.createSecureSession({ authenticated: true })))}`;
    expect(await c.me(other)).toBe(200);
    expect(await c.me(old)).toBe(200);
    const key = await makeKey(t);

    const res = await c.change(t.cookie, TEST_PASSWORD, "second password");
    expect(res.statusCode).toBe(204);
    const mine = cookieOf(res);
    expect(await c.me(mine)).toBe(200);
    for (const cookie of [other, old, t.cookie]) expect(await c.me(cookie)).toBe(401);
    // A cookie that is out can't change the password either.
    expect((await c.change(other, "second password", "third password")).statusCode).toBe(401);

    expect((await c.login(TEST_PASSWORD)).statusCode).toBe(401);
    expect((await c.login("second password")).statusCode).toBe(204);

    // Assistant keys aren't sessions: they keep working.
    const mcp = await t.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${key.token}`, accept: "application/json, text/event-stream" },
      payload: { jsonrpc: "2.0", id: 1, method: "ping" },
    });
    expect(mcp.statusCode).not.toBe(401);
    t.cookie = mine;
  });

  it("8 characters are enough, and changing twice works", async () => {
    const res = await c.change(t.cookie, "second password", "12345678");
    expect(res.statusCode).toBe(204);
    expect(await c.me(t.cookie)).toBe(401);
    t.cookie = cookieOf(res);
    expect(await c.me(t.cookie)).toBe(200);
  });

  it("the stored password outlives a restart: the environment's stays shut out", async () => {
    const again = await AuthState.load(t.db, "hash-from-the-environment");
    expect(await again.current()).toEqual({ hash: await storedHash(t), sessions: 2 });
  });

  it("a damaged row is an error, never the environment's password", async () => {
    const [row] = await t.db.select().from(setting).where(eq(setting.key, "auth_password"));
    await t.db.update(setting).set({ value: {} }).where(eq(setting.key, "auth_password"));
    await expect(AuthState.load(t.db, "hash-from-the-environment")).rejects.toThrow();
    await t.db.update(setting).set({ value: row!.value }).where(eq(setting.key, "auth_password"));
  });

  it("of two changes at once, one wins and the other is logged out", async () => {
    const a = await c.session("12345678");
    const b = await c.session("12345678");
    const [ra, rb] = await Promise.all([
      c.change(a, "12345678", "password from a"),
      c.change(b, "12345678", "password from b"),
    ]);
    expect([ra.statusCode, rb.statusCode].sort()).not.toEqual([204, 204]);
    const [won, password] = ra.statusCode === 204 ? [ra, "password from a"] : [rb, "password from b"];
    expect(won.statusCode).toBe(204);
    t.cookie = cookieOf(won);
    expect(await c.me(t.cookie)).toBe(200);
    expect((await c.login(password)).statusCode).toBe(204);
    expect(await c.me(a)).toBe(401);
    expect(await c.me(b)).toBe(401);
  });

  it("Activity says it was changed, and nothing about the password", async () => {
    const rows = await logged(t, "password.change");
    expect(rows).toHaveLength(3);
    const text = JSON.stringify(rows);
    for (const s of [await storedHash(t), "argon2", "second password", "12345678", "password from"])
      expect(text).not.toContain(s);
  });
});

describe("recovering with a code", () => {
  let t: TestApp;
  const c = client(() => t);
  beforeAll(async () => {
    t = await makeTestApp({ trustProxy: true });
  });
  afterAll(() => t?.close());

  it("codes are 12 clear characters, and typing is forgiving", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^([2-9A-HJ-NP-Z]{4}-){2}[2-9A-HJ-NP-Z]{4}$/);
    expect(new Set(Array.from({ length: 200 }, newCode)).size).toBe(200);
    for (const typed of ["k7qf2mxd9rta", " K7QF 2MXD 9RTA ", "k7qf–2mxd—9rta", "K7QF-2MXD-9RTA\n"])
      expect(normaliseCode(typed)).toBe("K7QF2MXD9RTA");
  });

  it("only the code's hash is stored, for 15 minutes", async () => {
    const { code, expiresAt } = await createRecoveryCode(t.db);
    const [row] = await t.db.select().from(setting).where(eq(setting.key, "auth_recovery"));
    const text = JSON.stringify(row);
    expect(text).not.toContain(code);
    expect(text).not.toContain(normaliseCode(code));
    const [now] = (await t.db.execute(sql`SELECT clock_timestamp() AS at`)) as unknown as { at: string }[];
    const left = expiresAt.getTime() - new Date(now!.at).getTime();
    expect(left).toBeGreaterThan(14 * 60_000);
    expect(left).toBeLessThanOrEqual(15 * 60_000);
  });

  it("the right code sets the password once and logs only this browser in", async () => {
    const other = await c.session(TEST_PASSWORD);
    const { code } = await createRecoveryCode(t.db);
    const res = await c.recover(code.toLowerCase().replaceAll("-", " "), "recovered one");
    expect(res.statusCode).toBe(204);
    t.cookie = cookieOf(res);
    expect(await c.me(t.cookie)).toBe(200);
    expect(await c.me(other)).toBe(401);
    expect((await c.login(TEST_PASSWORD)).statusCode).toBe(401);
    expect((await c.login("recovered one")).statusCode).toBe(204);
    // Used up.
    expect(await codeRow(t)).toBeUndefined();
    expect((await c.recover(code, "recovered two")).statusCode).toBe(403);
    expect((await c.login("recovered one")).statusCode).toBe(204);

    const rows = await logged(t, "password.recover");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorType).toBe("user");
    const text = JSON.stringify(rows);
    for (const s of [code, normaliseCode(code), "recovered", "argon2"]) expect(text).not.toContain(s);
  });

  it("a password that is too short doesn't use the code up", async () => {
    const { code } = await createRecoveryCode(t.db);
    expect((await c.recover(code, "short")).statusCode).toBe(400);
    expect((await codeRow(t))?.tries).toBe(0);
    expect((await c.recover(code, "recovered two")).statusCode).toBe(204);
  });

  it("no code, a wrong one and one that ran out get the same answer", async () => {
    const none = await c.recover("K7QF-2MXD-9RTA", "never set this");
    const { code } = await createRecoveryCode(t.db);
    const wrong = await c.recover(wrongCode(code), "never set this");
    await t.db.execute(sql`
      UPDATE setting SET value = jsonb_set(value, '{expires_at}', to_jsonb(clock_timestamp() - interval '1 second'))
      WHERE key = 'auth_recovery'`);
    const late = await c.recover(code, "never set this");
    for (const res of [none, wrong, late]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(none.json());
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    expect((await c.login("never set this")).statusCode).toBe(401);
  });

  it("a new code replaces the old one, and its tries", async () => {
    const first = await createRecoveryCode(t.db);
    await c.recover(wrongCode(first.code), "never set this");
    expect((await codeRow(t))?.tries).toBe(1);
    const second = await createRecoveryCode(t.db);
    expect((await codeRow(t))?.tries).toBe(0);
    expect((await c.recover(first.code, "never set this")).statusCode).toBe(403);
    expect((await c.recover(second.code, "recovered three")).statusCode).toBe(204);
  });

  it("changing the password voids a waiting code", async () => {
    const cookie = await c.session("recovered three");
    const { code } = await createRecoveryCode(t.db);
    expect((await c.change(cookie, "recovered three", "changed after")).statusCode).toBe(204);
    expect((await c.recover(code, "never set this")).statusCode).toBe(403);
  });
});

describe("guessing a code", () => {
  let t: TestApp;
  const c = client(() => t);
  beforeAll(async () => {
    t = await makeTestApp({ trustProxy: true });
  });
  afterAll(() => t?.close());

  it("four wrong tries leave it usable, five void it", async () => {
    const a = await createRecoveryCode(t.db);
    for (let i = 1; i < CODE_TRIES; i++)
      expect((await c.recover(wrongCode(a.code), "a guess here")).statusCode).toBe(403);
    expect((await c.recover(a.code, "fourth was fine")).statusCode).toBe(204);

    const b = await createRecoveryCode(t.db);
    for (let i = 0; i < CODE_TRIES; i++)
      expect((await c.recover(wrongCode(b.code), "a guess here")).statusCode).toBe(403);
    expect((await c.recover(b.code, "one too late")).statusCode).toBe(403);
    expect((await c.login("fourth was fine")).statusCode).toBe(204);
  });

  it("tries sent at once are all counted", async () => {
    const a = await createRecoveryCode(t.db);
    await Promise.all(Array.from({ length: CODE_TRIES - 1 }, () => c.recover(wrongCode(a.code), "a guess here")));
    expect((await codeRow(t))?.tries).toBe(CODE_TRIES - 1);

    const b = await createRecoveryCode(t.db);
    await Promise.all(Array.from({ length: 12 }, () => c.recover(wrongCode(b.code), "a guess here")));
    expect(await codeRow(t)).toBeUndefined();
    expect((await c.recover(b.code, "one too late")).statusCode).toBe(403);
  });

  it("one code sent many times at once works once", async () => {
    const { code } = await createRecoveryCode(t.db);
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => c.recover(code, `parallel number ${i}`)));
    const won = res.flatMap((r, i) => (r.statusCode === 204 ? [i] : []));
    expect(won).toHaveLength(1);
    expect((await c.login(`parallel number ${won[0]}`)).statusCode).toBe(204);
    expect(await c.me(cookieOf(res[won[0]!]!))).toBe(200);
  });
});

describe("rate limit", () => {
  let t: TestApp;
  const c = client(() => t);
  beforeAll(async () => {
    t = await makeTestApp({ trustProxy: true });
  });
  afterAll(() => t?.close());

  it("holds a client back after five wrong tries, whichever way it guesses", async () => {
    const ip = "203.0.113.7";
    expect((await c.login("wrong", ip)).statusCode).toBe(401);
    expect((await c.login("wrong", ip)).statusCode).toBe(401);
    expect((await c.change(t.cookie, "wrong", "a new password", ip)).statusCode).toBe(403);
    expect((await c.recover("K7QF-2MXD-9RTA", "a new password", ip)).statusCode).toBe(403);
    expect((await c.recover("K7QF-2MXD-9RTA", "a new password", ip)).statusCode).toBe(403);
    for (const res of [
      await c.recover("K7QF-2MXD-9RTA", "a new password", ip),
      await c.change(t.cookie, TEST_PASSWORD, "a new password", ip),
      await c.login(TEST_PASSWORD, ip),
    ]) {
      expect(res.statusCode).toBe(429);
      expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    }
    // Another client isn't held back.
    expect((await c.login(TEST_PASSWORD)).statusCode).toBe(204);
  });

  it("a blocked try doesn't count against the code", async () => {
    const ip = "203.0.113.8";
    for (let i = 0; i < 5; i++) await c.login("wrong", ip);
    const { code } = await createRecoveryCode(t.db);
    expect((await c.recover(wrongCode(code), "a new password", ip)).statusCode).toBe(429);
    expect((await codeRow(t))?.tries).toBe(0);
  });
});

describe("the password stays on this Rhizel", () => {
  it("not in the settings, the export or a backup", async () => {
    const t = await makeTestApp({ trustProxy: true });
    try {
      const c = client(() => t);
      const cookie = cookieOf(await c.change(t.cookie, TEST_PASSWORD, "a secret password"));
      await createRecoveryCode(t.db);
      const get = async (url: string) => {
        const res = await t.app.inject({ method: "GET", url, headers: { cookie } });
        expect(res.statusCode).toBe(200);
        return res.body;
      };
      const out = sink();
      await writeBackup(t.db, t.app.config, out.stream);
      const texts = {
        settings: await get("/api/settings"),
        export: await get("/api/export.json"),
        csv: await get("/api/export/settings.csv"),
        activity: await get("/api/activity"),
        backup: gunzipSync(out.bytes()).toString("latin1"),
      };
      const secrets = [
        "auth_password",
        "auth_recovery",
        "a secret password",
        await storedHash(t),
        (await codeRow(t))!.code_hash,
      ];
      for (const [name, text] of Object.entries(texts))
        for (const s of secrets) expect([name, text.includes(s)]).toEqual([name, false]);
    } finally {
      await t.close();
    }
  });

  // The newest migration restores in place, an older one drops and replays the schema.
  const latest = migrationJournal().length - 1;
  for (const migration of [latest, 10])
    it(`a restore keeps it, even from a backup made to carry one (migration ${migration})`, async () => {
      const t = await makeTestApp({ trustProxy: true, species: true });
      const dir = await mkdtemp(join(tmpdir(), "rhizel-password-"));
      try {
        const c = client(() => t);
        const cookie = cookieOf(await c.change(t.cookie, TEST_PASSWORD, "kept by the restore"));
        const hash = await storedHash(t);
        const settings = [
          { key: "digest_time", value: "06:45" },
          { key: "auth_password", value: { hash: "from-the-backup", sessions: 9 } },
          { key: "auth_recovery", value: { code_hash: "00", expires_at: "2099-01-01T00:00:00Z", tries: 0 } },
        ];
        const file = join(dir, "backup.tar.gz");
        await writeFile(
          file,
          await writeTarGz([
            {
              name: "rhizel-backup.json",
              data: JSON.stringify({
                app: "rhizel",
                format: 1,
                version: "0.0.9",
                commit: null,
                migration,
                created_at: "2026-11-03T10:00:00.000Z",
                counts: { settings: settings.length, photo_files: 0 },
                missing_photos: [],
              }),
            },
            { name: "data.json", data: JSON.stringify({ tables: { settings } }) },
          ]),
        );
        await withActor(USER, () => restoreBackup(t.db, t.app.config, t.app.backupLock, file));

        const read = await t.app.inject({ method: "GET", url: "/api/settings", headers: { cookie } });
        expect(read.json().digest_time).toBe("06:45"); // it did restore, and this session is still in
        expect(await storedHash(t)).toBe(hash);
        expect(await codeRow(t)).toBeUndefined();
        expect((await c.login("kept by the restore")).statusCode).toBe(204);
        expect((await c.login(TEST_PASSWORD)).statusCode).toBe(401);
        // The next change still finds its place.
        expect((await c.change(cookie, "kept by the restore", "and changed again")).statusCode).toBe(204);
      } finally {
        await t.close();
        await rm(dir, { recursive: true, force: true });
      }
    });
});
