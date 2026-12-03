import { describe, expect, it } from "vitest";
import {
  alertMessage,
  alertTopic,
  alertWords,
  isFloorSentinel,
  isLeakClassAlert,
  isT2Probe,
  RecordSafetyTestSchema,
  SafetyAckRequestSchema,
  SafetyMaintenanceRequestSchema,
  SafetySilenceRequestSchema,
  SafetyTestModeRequestSchema,
} from "../src/index.js";

describe("safety helpers & schemas", () => {
  it("identifies floor sentinels and T2 probes", () => {
    expect(isFloorSentinel({ id: "leak_floor" })).toBe(true);
    expect(isFloorSentinel({ id: "leak_other", meta: { binding_role: "floor_sentinel" } })).toBe(true);
    expect(isFloorSentinel({ id: "leak_tray_1", role: "floor_sentinel" })).toBe(true);
    expect(isFloorSentinel({ id: "leak_tray_1" })).toBe(false);

    expect(isT2Probe({ id: "leak_t2_1" })).toBe(true);
    expect(isT2Probe({ id: "leak_x", meta: { binding_role: "t2_containment" } })).toBe(true);
    expect(isT2Probe({ id: "leak_tray_1" })).toBe(false);
  });

  it("validates safety command request schemas", () => {
    expect(SafetyAckRequestSchema.parse({})).toEqual({ scope: "latch" });
    expect(SafetySilenceRequestSchema.parse({})).toEqual({ minutes: 15 });
    expect(SafetySilenceRequestSchema.safeParse({ minutes: 16 }).success).toBe(false);
    expect(SafetyMaintenanceRequestSchema.safeParse({ scope: "all_t1", minutes: 30 }).success).toBe(true);
    expect(SafetyMaintenanceRequestSchema.safeParse({ scope: "leak_tray_1", minutes: 0 }).success).toBe(true);
    expect(SafetyMaintenanceRequestSchema.safeParse({ scope: "leak_tray_1", minutes: 241 }).success).toBe(false);
    expect(
      SafetyTestModeRequestSchema.safeParse({ action: "start", entity: "leak_tray_1", timeout_s: 300 }).success,
    ).toBe(true);
    expect(SafetyTestModeRequestSchema.safeParse({ action: "stop" }).success).toBe(true);
    expect(
      RecordSafetyTestSchema.safeParse({ node_id: "rz-rack-a1b2c3", entity_id: "leak_tray_1", result: "passed" })
        .success,
    ).toBe(true);
  });

  it("classifies leak-class alerts and formats safety alert messages and deep links", () => {
    expect(isLeakClassAlert({ kind: "floor_leak", severity: "critical" })).toBe(true);
    expect(isLeakClassAlert({ kind: "leak", severity: "warning" })).toBe(false);
    expect(isLeakClassAlert({ kind: "node_offline", severity: "critical" })).toBe(true);
    expect(isLeakClassAlert({ kind: "node_offline", severity: "warning" })).toBe(false);
    expect(isLeakClassAlert({ kind: "out_of_range", severity: "critical" })).toBe(false);

    expect(alertTopic({ kind: "floor_leak", severity: "critical" })).toBe("urgent");
    expect(alertTopic({ kind: "maintenance_expiring", severity: "warning" })).toBe("warnings");
    expect(alertTopic({ kind: "sensor_test_due", severity: "warning" })).toBe("warnings");

    expect(alertWords({ kind: "floor_leak", metric: "leak_floor", value: null, limit: null })).toBe(
      "floor sentinel detected water",
    );
    // A numbered T2 probe reads as its tier, not the node's shorthand.
    expect(alertWords({ kind: "leak", metric: "leak_t2_1", value: null, limit: null })).toBe(
      "Containment tray 1 is wet",
    );
    expect(alertWords({ kind: "maintenance_expiring", metric: "leak_tray_1", value: null, limit: null })).toContain(
      "under 5 min",
    );

    const extMsg = alertMessage(
      {
        id: "a1",
        scope: { type: "node", id: "rz-rack-a1b2c3", name: "Main rack", system_ids: [] },
        kind: "maintenance_expiring",
        metric: "leak_tray_1",
        severity: "warning",
        opened_at: "2026-12-02T10:00:00Z",
        closed_at: null,
        acked_at: null,
        value: null,
        limit: null,
        test: false,
      },
      { baseUrl: "https://rhizel.example" },
    );
    expect(extMsg.url).toBe("https://rhizel.example/safety?extend=rz-rack-a1b2c3%3Aleak_tray_1");

    const rackMsg = alertMessage(
      {
        id: "a2",
        scope: { type: "rack", id: "r1", name: "Main rack", system_ids: [] },
        kind: "bus_disagreement",
        metric: null,
        severity: "critical",
        opened_at: "2026-12-02T10:00:00Z",
        closed_at: null,
        acked_at: null,
        value: null,
        limit: null,
        test: false,
      },
      { baseUrl: "https://rhizel.example" },
    );
    expect(rackMsg.url).toBe("https://rhizel.example/safety");
    expect(rackMsg.topic).toBe("urgent");
  });
});
