import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSeenVersion, markSeen } from "../src/about/service.js";
import { SPECIES_SYNC, withActor } from "../src/activity/context.js";
import { record } from "../src/activity/record.js";
import { activity, setting } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

const api = (method: "GET" | "POST" | "PATCH", url: string, payload?: object, cookie = t.cookie) =>
  t.app.inject({ method, url, headers: cookie ? { cookie } : {}, ...(payload && { payload }) });
const seen = async () => (await t.db.select().from(setting).where(eq(setting.key, "seen_version")))[0]?.value ?? null;
const forget = () => t.db.delete(setting).where(eq(setting.key, "seen_version"));
const RELEASE = { version: "0.2.0", commit: "abc1234", commits_since: 0 };

describe("seen version", () => {
  it("a brand-new install has already seen the version it starts with", async () => {
    expect(await t.db.select().from(activity)).toEqual([]);
    // Startup's own work (the built-in species sync) doesn't count as history.
    await withActor(SPECIES_SYNC, () => record(t.db, { action: "species.sync", data: { added: 9, updated: 0 } }));
    await initSeenVersion(t.db, RELEASE);
    expect(await seen()).toBe("0.2.0");
  });

  it("an install with history keeps it unset, so it sees this release's notes once", async () => {
    await forget();
    await api("PATCH", "/api/settings", { digest_time: "09:00" }); // any logged change
    await initSeenVersion(t.db, RELEASE);
    expect(await seen()).toBeNull();
  });

  it("a dev build never writes it", async () => {
    await forget();
    await initSeenVersion(t.db, { version: "dev", commit: null, commits_since: 0 });
    await markSeen(t.db, { version: "dev", commit: null, commits_since: 0 });
    expect(await seen()).toBeNull();
  });

  it("an earlier seen version stays until the grower closes the note", async () => {
    await markSeen(t.db, { ...RELEASE, version: "0.1.0" });
    await initSeenVersion(t.db, RELEASE);
    expect(await seen()).toBe("0.1.0");
  });
});

describe("/api/about", () => {
  it("needs a session", async () => {
    expect((await api("GET", "/api/about", undefined, "")).statusCode).toBe(401);
    expect((await api("POST", "/api/about/seen", undefined, "")).statusCode).toBe(401);
  });

  it("shows the build, the seen version, the last check and the switch", async () => {
    await markSeen(t.db, { ...RELEASE, version: "0.1.0" });
    expect((await api("GET", "/api/about")).json()).toEqual({
      version: "dev",
      commit: null,
      commits_since: 0,
      seen_version: "0.1.0",
      latest: null,
      release_check: false,
    });
  });

  it("POST /api/about/seen records the running version (a no-op on dev)", async () => {
    expect((await api("POST", "/api/about/seen")).statusCode).toBe(204);
    expect(await seen()).toBe("0.1.0"); // the test app is a dev build
  });
});

describe("release_check setting", () => {
  it("is off by default; switching it is a logged settings change", async () => {
    expect((await api("GET", "/api/settings")).json().release_check).toBe(false);
    const res = await api("PATCH", "/api/settings", { release_check: true });
    expect(res.json().release_check).toBe(true);
    const logs = await t.db.select().from(activity).where(eq(activity.action, "settings.update"));
    expect(logs.at(-1)!.data).toMatchObject({ changes: { release_check: [false, true] } });
    expect((await api("GET", "/api/about")).json().release_check).toBe(true);
  });
});
