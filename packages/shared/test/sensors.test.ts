import { describe, expect, it } from "vitest";
import { TopicsSchema } from "../src/notify.js";
import {
  ALERT_KINDS,
  type AlertKind,
  type AlertView,
  alertMessage,
  alertStaysWhileAway,
  alertTopic,
  alertWords,
  classify,
  isLeakClassAlert,
  measuredText,
  OUT_FOR_MS,
  ROLE_METRIC,
  TargetInputSchema,
  TargetsPutSchema,
  WATER_DEFAULT,
} from "../src/sensors.js";
import { SETTINGS_DEFAULTS } from "../src/settings.js";

const PH = { min: 5.8, max: 6.3 };

describe("classify (hysteresis)", () => {
  it("goes out of range at once", () => {
    expect(classify(6.4, PH, "ok")).toBe("warn");
    expect(classify(5.7, PH, "ok")).toBe("warn");
    expect(classify(6.0, PH, "ok")).toBe("ok");
  });
  it("comes back only 5 % of the width inside", () => {
    // width 0.5 → margin 0.025: back below 6.275
    expect(classify(6.28, PH, "warn")).toBe("warn");
    expect(classify(6.27, PH, "warn")).toBe("ok");
    expect(classify(5.82, PH, "warn")).toBe("warn");
    expect(classify(5.83, PH, "warn")).toBe("ok");
  });
  it("uses the built-in water limits", () => {
    expect(classify(26.5, WATER_DEFAULT, "ok")).toBe("crit");
    expect(classify(24.5, WATER_DEFAULT, "ok")).toBe("warn");
    expect(classify(14, WATER_DEFAULT, "ok")).toBe("warn");
    // width 9 → margin 0.45
    expect(classify(25.9, WATER_DEFAULT, "crit")).toBe("crit");
    expect(classify(25.5, WATER_DEFAULT, "crit")).toBe("warn");
    expect(classify(23.6, WATER_DEFAULT, "warn")).toBe("warn");
    expect(classify(23.5, WATER_DEFAULT, "warn")).toBe("ok");
  });
  it("drops from critical straight to ok when the value is well inside", () => {
    expect(classify(20, WATER_DEFAULT, "crit")).toBe("ok");
  });
  it("one-sided limits use 5 % of the limit", () => {
    expect(classify(31, { max: 30 }, "ok")).toBe("warn");
    expect(classify(29, { max: 30 }, "warn")).toBe("warn");
    expect(classify(28.4, { max: 30 }, "warn")).toBe("ok");
  });
  it("no limits is always ok", () => {
    expect(classify(99, {}, "warn")).toBe("ok");
  });
});

describe("targets input", () => {
  it("rejects a minimum above the maximum", () => {
    expect(TargetInputSchema.safeParse({ min: 6.3, max: 5.8 }).success).toBe(false);
  });
  it("rejects an urgent limit inside the range", () => {
    expect(TargetInputSchema.safeParse({ min: 5.8, max: 6.3, crit_max: 6 }).success).toBe(false);
    expect(TargetInputSchema.safeParse({ min: 5.8, max: 6.3, crit_min: 6 }).success).toBe(false);
  });
  it("accepts a full set and null (back to the plants)", () => {
    expect(TargetInputSchema.safeParse({ min: 5.8, max: 6.3, crit_min: 5, crit_max: 7 }).success).toBe(true);
    expect(TargetsPutSchema.safeParse({ ph: null, water_c: { max: 25 } }).success).toBe(true);
    expect(TargetsPutSchema.safeParse({ level: null }).success).toBe(false);
  });
});

describe("metrics", () => {
  it("maps entity roles to metrics", () => {
    expect(ROLE_METRIC).toEqual({
      ph: "ph",
      ec: "ec",
      water_temp: "water_c",
      air_temp: "air_c",
      air_rh: "humidity_pct",
    });
  });
  it("humidity waits 30 min, the rest 10", () => {
    expect(OUT_FOR_MS.humidity_pct).toBe(30 * 60_000);
    expect(OUT_FOR_MS.ph).toBe(10 * 60_000);
  });
});

const alert = (over: Partial<AlertView> = {}): AlertView => ({
  id: "a1",
  scope: { type: "reservoir", id: "r1", name: "Pepper bucket", system_ids: ["s1", "s2"] },
  kind: "out_of_range",
  metric: "water_c",
  severity: "critical",
  opened_at: "2026-11-28T14:20:00Z",
  closed_at: null,
  acked_at: null,
  value: 26.4,
  limit: 26,
  test: false,
  ...over,
});

describe("alert categories and messages", () => {
  it("picks the category", () => {
    expect(alertTopic({ kind: "out_of_range", severity: "critical" })).toBe("urgent");
    expect(alertTopic({ kind: "level_critical", severity: "critical" })).toBe("urgent");
    expect(alertTopic({ kind: "out_of_range", severity: "warning" })).toBe("warnings");
    expect(alertTopic({ kind: "node_offline", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "broker_down", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "level_fault", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "uncalibrated", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "calibration_due", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "probe_slope_low", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "config_out_of_sync", severity: "warning" })).toBe("node_health");
    expect(alertTopic({ kind: "pen_mismatch", severity: "warning" })).toBe("warnings");
  });
  it("formats M5b alert kinds plainly", () => {
    expect(alertWords({ kind: "uncalibrated", metric: "ph", value: null, limit: null })).toBe("pH is uncalibrated");
    expect(alertWords({ kind: "calibration_due", metric: "ph", value: null, limit: null })).toBe(
      "pH calibration is due",
    );
    expect(alertWords({ kind: "probe_slope_low", metric: "ph", value: 81.2, limit: 85 })).toBe(
      "pH probe slope is low (81.2%)",
    );
    expect(alertWords({ kind: "pen_mismatch", metric: "ph", value: 6.6, limit: 6.1 })).toBe(
      "pen and node disagree on pH (6.1 vs 6.6)",
    );
    expect(alertWords({ kind: "config_out_of_sync", metric: null, value: null, limit: null })).toBe(
      "settings not applied on node",
    );
  });
  it("says what's wrong plainly", () => {
    const m = alertMessage(alert(), { baseUrl: "https://x.test/" });
    expect(`${m.title} ${m.body}`).toContain("Pepper bucket: water is 26.4 °C (limit 26)");
    expect(m.tag).toBe("alert-a1");
    expect(m.topic).toBe("urgent");
    expect(m.url).toBe("https://x.test/systems/s1");
    expect(m.level).toBe("warning");
  });
  it("rounds a measured water temperature to 1 decimal", () => {
    const m = alertMessage(alert({ value: 26.4321 }), { baseUrl: "https://x.test" });
    expect(m.body).toContain("water is 26.4 °C (limit 26)");
    const back = alertMessage(alert({ value: 24.821 }), { baseUrl: "https://x.test", closed: true });
    expect(back.body).toContain("water back to 24.8 °C");
    expect(measuredText("ph", 6.12345)).toBe("6.12");
    expect(measuredText("ec", 1.5)).toBe("1.5");
    expect(measuredText("water_c", 18.821)).toBe("18.8");
  });
  it("never rounds a value onto a limit it isn't on", () => {
    expect(measuredText("ph", 6.3004, [5.8, 6.3])).toBe("6.3004");
    expect(measuredText("ph", 5.7996, [5.8, 6.3])).toBe("5.7996");
    expect(measuredText("ph", 6.3, [5.8, 6.3])).toBe("6.3");
    expect(measuredText("ph", 6.31234, [5.8, 6.3])).toBe("6.31");
    expect(measuredText("water_c", 26.04, [null, 26])).toBe("26.04");
    expect(measuredText("ec", 2.0000000000001, [2])).toBe("2.0000000000001");
    expect(alertWords(alert({ value: 26.04 }))).toBe("water is 26.04 °C (limit 26)");
  });
  it("words low water, and its end, without a value", () => {
    const low = alert({ kind: "level_low", metric: null, value: 0, limit: null });
    expect(alertMessage(low, { baseUrl: "https://x.test" })).toMatchObject({
      body: expect.stringContaining("Pepper bucket: water level is low"),
      topic: "urgent",
    });
    expect(alertMessage(low, { baseUrl: "https://x.test", closed: true }).body).toContain(
      "Pepper bucket: water level back to normal",
    );
    expect(isLeakClassAlert({ kind: "level_low", severity: "critical" })).toBe(false);
  });
  it("says when an urgent one is back", () => {
    const m = alertMessage(alert({ value: 24.8 }), { baseUrl: "https://x.test", closed: true });
    expect(`${m.title} ${m.body}`).toContain("Pepper bucket: water back to 24.8 °C");
    expect(m.level).toBe("normal");
    // It follows the Urgent it ends, even if it came down to a warning first.
    expect(alertMessage(alert({ severity: "warning" }), { baseUrl: "https://x.test", closed: true }).topic).toBe(
      "urgent",
    );
  });
  it("links node alerts to the node", () => {
    const m = alertMessage(
      alert({
        kind: "node_offline",
        metric: null,
        severity: "warning",
        value: null,
        limit: null,
        scope: { type: "node", id: "rz-pot-1", name: "Basil pot node", system_ids: [] },
      }),
      { baseUrl: "https://x.test" },
    );
    expect(m.url).toBe("https://x.test/nodes/rz-pot-1");
    expect(`${m.title} ${m.body}`).toContain("Basil pot node");
    expect(m.topic).toBe("node_health");
  });
});

describe("notification categories", () => {
  it("knows the new categories and drops the old one", () => {
    expect(TopicsSchema.safeParse(["urgent", "sensor_tasks"]).success).toBe(true);
    expect(TopicsSchema.safeParse(["bogus"]).success).toBe(false);
  });
  it("an app from before the categories still saves: its old alert topic becomes the three that replaced it", () => {
    expect(TopicsSchema.parse(["digest", "alert"])).toEqual(["digest", "urgent", "warnings", "node_health"]);
    expect(TopicsSchema.parse(["alert", "urgent"])).toEqual(["urgent", "warnings", "node_health"]);
  });
  it("test systems stay quiet by default", () => {
    expect(SETTINGS_DEFAULTS.notify_test_systems).toBe(false);
  });
});

describe("plain words (review)", () => {
  it("a quiet sensor is named in words, not by its id", () => {
    expect(alertWords({ kind: "stale_entity", metric: "water_temp", value: null, limit: null })).toBe(
      "water temperature has gone quiet",
    );
    expect(alertWords({ kind: "stale_entity", metric: "soil_moisture", value: null, limit: null })).toBe(
      "soil moisture has gone quiet",
    );
  });
});

describe("what away mode still sends", () => {
  // [as a warning, as critical]. A new kind doesn't compile here until someone decides.
  const TABLE: Record<AlertKind, [boolean, boolean]> = {
    out_of_range: [false, true],
    level_critical: [true, true],
    level_low: [true, true],
    node_offline: [true, true],
    battery_low: [false, true],
    stale_entity: [true, true],
    level_fault: [true, true],
    broker_down: [true, true],
    uncalibrated: [false, true],
    calibration_due: [false, true],
    probe_slope_low: [false, true],
    pen_mismatch: [false, true],
    config_out_of_sync: [false, true],
    leak: [true, true],
    floor_leak: [true, true],
    bus_tripped: [true, true],
    bus_disagreement: [true, true],
    safe_hold: [true, true],
    probe_fault: [true, true],
    maintenance_expiring: [true, true],
    sensor_test_due: [false, true],
    rack_node_silent: [true, true],
  };
  it.each([...ALERT_KINDS])("%s", (kind) => {
    expect([
      alertStaysWhileAway({ kind, severity: "warning" }),
      alertStaysWhileAway({ kind, severity: "critical" }),
    ]).toEqual(TABLE[kind]);
  });
});
