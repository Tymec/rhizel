import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { writeAtomic } from "../src/photos/store.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "write-atomic-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it("leaves only the finished file", async () => {
  await writeAtomic(join(dir, "a/b.jpg"), Buffer.from("x"));
  expect(await readdir(join(dir, "a"))).toEqual(["b.jpg"]);
});

it("leaves no half-written file behind when it fails", async () => {
  // A folder in the way: the rename fails after the write.
  await mkdir(join(dir, "b.jpg/in-the-way"), { recursive: true });
  await expect(writeAtomic(join(dir, "b.jpg"), Buffer.from("x"))).rejects.toThrow();
  expect(await readdir(dir)).toEqual(["b.jpg"]);
});
