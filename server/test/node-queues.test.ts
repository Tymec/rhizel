import { describe, expect, it } from "vitest";
import { NodeQueues } from "../src/ingest/client.js";

describe("per-node queues", () => {
  it("keep a node's messages in order and drop (and count) what's past the cap", async () => {
    const dropped: string[] = [];
    const q = new NodeQueues(3, (key) => dropped.push(key));
    const done: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    q.push("a", () => gate);
    for (let i = 1; i <= 4; i++) q.push("a", async () => void done.push(i));
    expect(dropped).toEqual(["a", "a"]);
    release();
    await q.idle();
    expect(done).toEqual([1, 2]);
    expect(q.size("a")).toBe(0);
  });
});
