import { describe, expect, it } from "vitest";
import { createBackupLock } from "../src/backup/lock.js";

describe("backup lock", () => {
  it("a restore waits for writes already running, and no new ones start", async () => {
    const lock = createBackupLock();
    const done = lock.enterWrite();
    let started = false;
    const restore = lock.run("restore", async () => {
      started = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(lock.busy()).toBe("restore"); // new writes are turned away from now on
    expect(started).toBe(false); // but the one in flight finishes first
    done();
    await restore;
    expect(started).toBe(true);
  });

  it("take is immediate: a second job is refused before any await", () => {
    const lock = createBackupLock();
    const release = lock.take("backup");
    expect(() => lock.take("restore")).toThrow("A backup is being made");
    release();
    expect(lock.busy()).toBe(null);
  });
});
