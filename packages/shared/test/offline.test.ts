import { describe, expect, it } from "vitest";
import {
  DoneSchema,
  IDEMPOTENCY_HEADER,
  isQueuedRoute,
  JournalInputSchema,
  SkipSchema,
  SnoozeSchema,
} from "../src/index.js";

const T = "2026-11-25T14:31:00+01:00";

describe("offline queue schemas", () => {
  it("task actions carry the tap time and when the task was seen", () => {
    expect(DoneSchema.parse({ at: T, seen_at: T })).toMatchObject({ seen_at: T });
    expect(SnoozeSchema.parse({ days: 2, at: T, seen_at: T })).toMatchObject({ days: 2, at: T, seen_at: T });
    expect(SkipSchema.parse({ at: T, seen_at: T })).toEqual({ at: T, seen_at: T });
    expect(SkipSchema.parse({})).toEqual({});
  });
  it("a journal note may bring its own id", () => {
    const id = "9b1f6c2e-5d8a-4c1e-9f0a-1b2c3d4e5f60";
    expect(JournalInputSchema.parse({ text: "Rooting", id }).id).toBe(id);
    expect(JournalInputSchema.safeParse({ text: "x", id: "nope" }).success).toBe(false);
  });
  it("knows which writes may queue", () => {
    expect(IDEMPOTENCY_HEADER).toBe("idempotency-key");
    for (const r of [
      "POST /api/maintenance",
      "POST /api/readings",
      "POST /api/tasks/rule:abc/done",
      "POST /api/tasks/9b1f6c2e-5d8a-4c1e-9f0a-1b2c3d4e5f60/snooze",
      "POST /api/tasks/x/skip",
      "POST /api/plants/9b1f6c2e-5d8a-4c1e-9f0a-1b2c3d4e5f60/journal",
      "POST /api/photos",
      "POST /api/env-readings",
    ])
      expect([r, isQueuedRoute(r.split(" ")[0]!, r.split(" ")[1]!)]).toEqual([r, true]);
    expect(isQueuedRoute("PATCH", "/api/plants/x")).toBe(false);
    expect(isQueuedRoute("POST", "/api/plants")).toBe(false);
    expect(isQueuedRoute("DELETE", "/api/maintenance/x")).toBe(false);
  });
});
