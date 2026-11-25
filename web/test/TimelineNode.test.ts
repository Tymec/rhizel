import type { TimelineEvent } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { eventText } from "../src/components/Timeline";

const ev = (type: string): TimelineEvent => ({
  id: `node_event:${type}`,
  time: "2026-11-25T12:00:00Z",
  kind: "node_event",
  data: { type, node_id: "rz-unit-a1b2c3", node_name: "Pepper bucket" },
});

describe("node events in a system's history", () => {
  it("say what happened in plain words", () => {
    expect(eventText(ev("came_online"))).toBe("Pepper bucket came online");
    expect(eventText(ev("went_offline"))).toBe("Pepper bucket went offline");
    expect(eventText(ev("attached"))).toBe("Pepper bucket attached");
    expect(eventText(ev("detached"))).toBe("Pepper bucket detached");
    expect(eventText(ev("config_applied"))).toBe("Pepper bucket took its new settings");
    expect(eventText(ev("config_rejected"))).toBe("Pepper bucket refused its new settings");
    expect(eventText(ev("something_new"))).toBe("Pepper bucket: something_new");
  });
});
