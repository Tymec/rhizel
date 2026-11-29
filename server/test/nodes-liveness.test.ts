import { describe, expect, it } from "vitest";
import { liveness } from "../src/nodes/liveness.js";

const at = (s: string) => new Date(`2026-11-25T${s}Z`);
const battery = {
  power: "battery" as const,
  conn: "asleep" as const,
  connAt: at("14:20:00"),
  lastSeenAt: at("14:20:00"),
  reportS: 10_800,
};

describe("liveness", () => {
  it("mains nodes go by what they last said", () => {
    expect(
      liveness(
        { power: "usb", conn: "online", connAt: at("10:00:00"), nextWakeAt: null, lastSeenAt: null, reportS: null },
        at("12:00:00"),
      ),
    ).toBe("online");
    expect(
      liveness(
        { power: "usb", conn: "offline", connAt: at("10:00:00"), nextWakeAt: null, lastSeenAt: null, reportS: null },
        at("12:00:00"),
      ),
    ).toBe("offline");
    expect(
      liveness(
        { power: "usb", conn: "unknown", connAt: null, nextWakeAt: null, lastSeenAt: null, reportS: null },
        at("12:00:00"),
      ),
    ).toBe("unknown");
  });
  it("a battery node is asleep until its wake plus a grace of max(2 min, 10 % of the interval)", () => {
    const n = { ...battery, nextWakeAt: at("17:20:00") };
    expect(liveness(n, at("17:00:00"))).toBe("asleep");
    // 10 % of 3 h = 18 min
    expect(liveness(n, at("17:37:59"))).toBe("asleep");
    expect(liveness(n, at("17:38:01"))).toBe("late");
  });
  it("is offline after two missed wakes plus 5 minutes from when it was last heard, like the Node offline alert", () => {
    const n = { ...battery, nextWakeAt: at("17:20:00") };
    expect(liveness(n, at("20:24:59"))).toBe("late");
    expect(liveness(n, at("20:25:01"))).toBe("offline");
  });
  it("a short interval still gets 2 minutes of grace", () => {
    const n = { ...battery, reportS: 60, lastSeenAt: at("17:19:00"), nextWakeAt: at("17:20:00") };
    expect(liveness(n, at("17:21:59"))).toBe("asleep");
    expect(liveness(n, at("17:22:01"))).toBe("late");
  });
  it("a battery node that is awake is online; one that said offline is offline", () => {
    expect(liveness({ ...battery, conn: "online", nextWakeAt: null }, at("12:00:00"))).toBe("online");
    expect(liveness({ ...battery, conn: "offline", nextWakeAt: null }, at("12:00:00"))).toBe("offline");
  });
});
