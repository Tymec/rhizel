import { describe, expect, it } from "vitest";
import {
  ACTIVITY_ACTIONS,
  attachRefusal,
  KeyCreateSchema,
  makeSetupCode,
  NodeAttachSchema,
  NodeCreateSchema,
  NodeUpdateSchema,
  parseSetupCode,
  SETTINGS_DEFAULTS,
  SimCreateSchema,
  SystemPatchSchema,
  WAKE_DEFAULT_S,
  WAKE_MAX_S,
  WAKE_MIN_S,
  WAKE_PRESETS_S,
} from "../src/index.js";

describe("setup code", () => {
  it("is rz1:<host>:<port>:<password> and round-trips", () => {
    const code = makeSetupCode("192.0.2.10", 1883, "K7QM-4XHT");
    expect(code).toBe("rz1:192.0.2.10:1883:K7QM-4XHT");
    expect(parseSetupCode(code)).toEqual({ host: "192.0.2.10", port: 1883, password: "K7QM-4XHT" });
    expect(parseSetupCode(" rz1:broker.lan:8883:ABCD-EFGH ")).toEqual({
      host: "broker.lan",
      port: 8883,
      password: "ABCD-EFGH",
    });
  });
  it("refuses anything else", () => {
    for (const s of [
      "rz1:host:abc:X",
      "rz2:h:1883:ABCD-EFGH",
      "rz1:h:1883",
      "rz1::1883:ABCD-EFGH",
      "rz1:h:70000:ABCD-EFGH",
    ])
      expect(parseSetupCode(s), s).toBeNull();
  });
});

describe("node inputs", () => {
  it("checks the node id", () => {
    expect(NodeCreateSchema.safeParse({ id: "rz-unit-a1b2c3" }).success).toBe(true);
    expect(NodeCreateSchema.safeParse({ id: "rz-unit-A1B2C3" }).success).toBe(false);
    expect(NodeCreateSchema.safeParse({ id: "unit-a1b2c3" }).success).toBe(false);
  });
  it("keeps the wake interval between 1 minute and 24 hours", () => {
    expect([WAKE_MIN_S, WAKE_MAX_S, WAKE_DEFAULT_S]).toEqual([60, 86400, 10800]);
    expect(WAKE_PRESETS_S).toEqual([900, 3600, 10800, 21600, 86400]);
    expect(NodeUpdateSchema.safeParse({ report_s: 59 }).success).toBe(false);
    expect(NodeUpdateSchema.safeParse({ report_s: 86401 }).success).toBe(false);
    expect(NodeUpdateSchema.safeParse({ report_s: 3600, name: "Monstera pot" }).success).toBe(true);
    expect(NodeUpdateSchema.safeParse({ name: "" }).success).toBe(false);
  });
  it("attaches by system id, simulates unit or pot nodes", () => {
    expect(NodeAttachSchema.safeParse({ system_id: "not-a-uuid" }).success).toBe(false);
    expect(SimCreateSchema.safeParse({ kind: "pot" }).success).toBe(true);
    expect(SimCreateSchema.safeParse({ kind: "doser" }).success).toBe(false);
  });
});

describe("developer mode, dev keys, test systems", () => {
  it("is off by default", () => {
    expect(SETTINGS_DEFAULTS.developer_mode).toBe(false);
  });
  it("lets a key carry the dev scope", () => {
    expect(KeyCreateSchema.parse({ name: "laptop", scopes: ["dev"] }).scopes).toEqual(["dev"]);
  });
  it("lets a system be marked as test", () => {
    expect(SystemPatchSchema.parse({ is_test: true }).is_test).toBe(true);
  });
  it("logs node and sim actions", () => {
    for (const a of [
      "node.add",
      "node.update",
      "node.attach",
      "node.detach",
      "node.remove",
      "node.password",
      "sim.create",
      "sim.remove",
      "sim.inject",
    ])
      expect(ACTIVITY_ACTIONS).toContain(a);
  });
});

describe("attachRefusal", () => {
  const sys = { isTest: false, hasReservoir: true };
  it("keeps simulated nodes on test systems", () => {
    expect(attachRefusal({ simulated: true, classes: [] }, sys)).toBe("test_only");
    expect(attachRefusal({ simulated: true, classes: [] }, { ...sys, isTest: true })).toBeNull();
  });
  it("lets a simulated node onto any system with the development flag, other rules still apply", () => {
    expect(attachRefusal({ simulated: true, classes: [] }, sys, { simOnAnySystem: true })).toBeNull();
    expect(attachRefusal({ simulated: true, classes: [] }, sys, { simOnAnySystem: false })).toBe("test_only");
    const dry = { isTest: false, hasReservoir: false };
    expect(attachRefusal({ simulated: true, classes: ["ph"] }, dry, { simOnAnySystem: true })).toBe("no_water");
  });
  it("needs water for chemistry, and only for chemistry", () => {
    const dry = { isTest: false, hasReservoir: false };
    expect(attachRefusal({ simulated: false, classes: ["ph", null] }, dry)).toBe("no_water");
    expect(attachRefusal({ simulated: false, classes: ["humidity", "moisture", null] }, dry)).toBeNull();
    expect(attachRefusal({ simulated: false, classes: ["ec"] }, sys)).toBeNull();
  });
});
