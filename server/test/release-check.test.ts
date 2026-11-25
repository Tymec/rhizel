import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createReleaseChecker } from "../src/about/releaseCheck.js";
import { setting } from "../src/db/schema.js";
import { makeTick } from "../src/notify/scheduler.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

const HOUR = 3_600_000;
const T0 = new Date("2026-12-01T08:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const config = () => t.app.config;
const stored = async () => (await t.db.select().from(setting).where(eq(setting.key, "latest_release")))[0]?.value;
const setCheck = (on: boolean) =>
  t.app.inject({
    method: "PATCH",
    url: "/api/settings",
    headers: { cookie: t.cookie },
    payload: { release_check: on },
  });

/** A fetch that answers `body` (or throws) and counts its calls. */
function fakeFetch(answer: { status: number; body?: unknown } | "throw") {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(String(url));
    if (answer === "throw") throw new Error("offline");
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
  }) as typeof fetch;
  return { impl, calls };
}
const RELEASE = { tag_name: "v0.2.0", html_url: "https://github.com/o/r/releases/tag/v0.2.0" };

beforeEach(async () => {
  await t.db.delete(setting).where(eq(setting.key, "latest_release"));
  await setCheck(false);
});

describe("release check", () => {
  it("does nothing while switched off", async () => {
    const f = fakeFetch({ status: 200, body: RELEASE });
    expect(await createReleaseChecker(f.impl)(t.db, config(), T0)).toBe("skipped");
    expect(f.calls).toEqual([]);
  });

  it("switched on: asks the repo's latest release and stores it, then not again for a day", async () => {
    await setCheck(true);
    const f = fakeFetch({ status: 200, body: RELEASE });
    const check = createReleaseChecker(f.impl);
    expect(await check(t.db, config(), T0)).toBe("stored");
    expect(f.calls).toEqual([`https://api.github.com/repos/${config().releaseRepo}/releases/latest`]);
    expect(await stored()).toEqual({ version: "0.2.0", url: RELEASE.html_url, checked_at: T0.toISOString() });
    expect(await check(t.db, config(), at(23 * HOUR))).toBe("skipped");
    expect(await check(t.db, config(), at(25 * HOUR))).toBe("stored");
    expect(f.calls).toHaveLength(2);

    const getAbout = () => t.app.inject({ method: "GET", url: "/api/about", headers: { cookie: t.cookie } });
    expect((await getAbout()).json().latest).toMatchObject({ version: "0.2.0" });
    await setCheck(false); // switched off: what it found isn't shown any more
    expect((await getAbout()).json().latest).toBeNull();
  });

  it("a failure (private repo, offline, not a version) keeps what was stored and waits a day to retry", async () => {
    await setCheck(true);
    const old = { version: "0.1.5", url: "u", checked_at: at(-30 * HOUR).toISOString() };
    await t.db.insert(setting).values({ key: "latest_release", value: old });
    for (const [answer, reason] of [
      [{ status: 404, body: { message: "Not Found" } }, "failed: HTTP 404"],
      ["throw" as const, "failed: offline"],
      [{ status: 200, body: { tag_name: "nightly", html_url: "x" } }, "failed: not a release tag"],
      [{ status: 200, body: "garbage" }, "failed: not a release tag"],
    ] as const) {
      const f = fakeFetch(answer);
      const check = createReleaseChecker(f.impl);
      expect(await check(t.db, config(), T0)).toBe(reason);
      expect(await check(t.db, config(), at(60_000))).toBe("skipped"); // the next minute's tick
      expect(f.calls).toHaveLength(1);
      expect(await stored()).toEqual(old);
    }
  });

  it("switching it off and on after a failure tries again at once", async () => {
    await setCheck(true);
    const f = fakeFetch({ status: 404 });
    const check = createReleaseChecker(f.impl);
    expect(await check(t.db, config(), T0)).toBe("failed: HTTP 404");
    await setCheck(false);
    expect(await check(t.db, config(), at(60_000))).toBe("skipped");
    await setCheck(true);
    expect(await check(t.db, config(), at(120_000))).toBe("failed: HTTP 404");
    expect(f.calls).toHaveLength(2);
  });

  it("the scheduler's tick runs it in the background", async () => {
    await setCheck(true);
    const f = fakeFetch({ status: 200, body: RELEASE });
    const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;
    await makeTick({ db: t.db, config: config(), log: quiet, lock: t.app.backupLock, fetchImpl: f.impl })(T0);
    await expect.poll(stored).toMatchObject({ version: "0.2.0" });
  });
});
