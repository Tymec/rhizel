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

  it("nothing is deleted while a job runs, and a backup waits for a deletion but not for other writes", async () => {
    const lock = createBackupLock();
    const written = lock.enterWrite();
    const deleted = lock.enterDelete()!;
    let started = false;
    const backup = lock.run("backup", async () => {
      started = true;
      expect(lock.enterDelete()).toBeNull();
    });
    expect(lock.enterDelete()).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toBe(false);
    deleted();
    deleted(); // counts once
    await backup;
    expect(started).toBe(true);

    // A deletion is a write too, so a restore waits for both.
    const again = lock.enterDelete()!;
    let restored = false;
    const restore = lock.run("restore", async () => {
      restored = true;
    });
    again();
    await new Promise((r) => setTimeout(r, 20));
    expect(restored).toBe(false);
    written();
    await restore;
    expect(restored).toBe(true);
  });
});
