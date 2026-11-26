import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validatePath } from "../src/cli/check.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/valid", import.meta.url));

describe("validatePath", () => {
  it("passes the valid fixtures", () => {
    expect(validatePath(FIXTURES)).toEqual([]);
  });
  it("reports each bad line of a mosquitto_sub -v capture with its line number", () => {
    const dir = mkdtempSync(join(tmpdir(), "proto-"));
    const file = join(dir, "capture.txt");
    writeFileSync(
      file,
      [
        'rhizel/rz-unit-a1b2c3/e/ph/state {"val":6.1,"q":"ok"}',
        "rhizel/rz-unit-a1b2c3/status online",
        'rhizel/rz-unit-a1b2c3/e/ph/state {"val":"x"}',
        "",
      ].join("\n"),
    );
    const out = validatePath(file);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/capture\.txt:3 rhizel\/rz-unit-a1b2c3\/e\/ph\/state: val: expected number/);
  });
  it("reports an unknown topic", () => {
    const dir = mkdtempSync(join(tmpdir(), "proto-"));
    writeFileSync(join(dir, "one.json"), JSON.stringify({ topic: "rhizel/nope/meta", payload: {} }));
    expect(validatePath(dir)[0]).toContain("unknown topic");
  });
});
