import { describe, expect, it } from "vitest";
import { parseTopic, SERVER_STATUS_TOPIC, topic } from "../src/index.js";

const ID = "rz-unit-a1b2c3";

describe("parseTopic", () => {
  it("reads an entity state topic", () => {
    expect(parseTopic(`rhizel/${ID}/e/ph/state`)).toEqual({ node: ID, kind: "state", entity: "ph" });
    expect(parseTopic(`rhizel/${ID}/e/lg_main/set`)).toEqual({ node: ID, kind: "set", entity: "lg_main" });
  });
  it("reads a job topic with its mover", () => {
    expect(parseTopic(`rhizel/${ID}/job/drain_pump`)).toEqual({ node: ID, kind: "job", mover: "drain_pump" });
  });
  it("reads the node-level topics", () => {
    expect(parseTopic(`rhizel/${ID}/status`)).toEqual({ node: ID, kind: "status" });
    expect(parseTopic(`rhizel/${ID}/meta`)).toEqual({ node: ID, kind: "meta" });
    expect(parseTopic(`rhizel/${ID}/safety`)).toEqual({ node: ID, kind: "safety" });
    expect(parseTopic(`rhizel/${ID}/event`)).toEqual({ node: ID, kind: "event" });
    expect(parseTopic(`rhizel/${ID}/config/desired`)).toEqual({ node: ID, kind: "config_desired" });
    expect(parseTopic(`rhizel/${ID}/config/reported`)).toEqual({ node: ID, kind: "config_reported" });
    expect(parseTopic(`rhizel/${ID}/cmd`)).toEqual({ node: ID, kind: "cmd" });
    expect(parseTopic(`rhizel/${ID}/cmd/result`)).toEqual({ node: ID, kind: "cmd_result" });
  });
  it("knows the server's own status topic", () => {
    expect(parseTopic(SERVER_STATUS_TOPIC)).toEqual({ server: true });
  });
  it("refuses anything else", () => {
    for (const t of [
      "rhizel/RZ-bad/meta",
      "rhizel/rz-unit-a1b2c/meta",
      "other/x",
      `rhizel/${ID}/e/ph`,
      `rhizel/${ID}/e/PH/state`,
      `rhizel/${ID}/meta/extra`,
      `rhizel/${ID}/job`,
      `rhizel/${ID}/unknown`,
      "",
    ])
      expect(parseTopic(t), t).toBeNull();
  });
});

describe("topic builders", () => {
  it("build what parseTopic reads", () => {
    expect(topic.state(ID, "ph")).toBe(`rhizel/${ID}/e/ph/state`);
    expect(topic.set(ID, "lg_main")).toBe(`rhizel/${ID}/e/lg_main/set`);
    expect(topic.job(ID, "drain_pump")).toBe(`rhizel/${ID}/job/drain_pump`);
    expect(topic.configDesired(ID)).toBe(`rhizel/${ID}/config/desired`);
    expect(topic.cmdResult(ID)).toBe(`rhizel/${ID}/cmd/result`);
    for (const t of [
      topic.status(ID),
      topic.meta(ID),
      topic.safety(ID),
      topic.event(ID),
      topic.cmd(ID),
      topic.configReported(ID),
    ])
      expect(parseTopic(t)).not.toBeNull();
  });
});
