import { describe, expect, it } from "vitest";
import { parseDescribe } from "../src/index.js";

describe("parseDescribe (git describe --tags --long --always)", () => {
  it("reads the tag, the commits since it and the commit", () => {
    expect(parseDescribe("v0.1.0-12-gabc1234", "abc1234")).toEqual({
      version: "0.1.0",
      commit: "abc1234",
      commits_since: 12,
    });
    expect(parseDescribe("v0.1.0-0-gabc1234", undefined)).toEqual({
      version: "0.1.0",
      commit: "abc1234",
      commits_since: 0,
    });
  });
  it("ignores a dirty marker", () => {
    expect(parseDescribe("v0.2.3-4-gdeadbee-dirty", undefined)).toEqual({
      version: "0.2.3",
      commit: "deadbee",
      commits_since: 4,
    });
  });
  it("is a dev build without a release tag, or without the build args", () => {
    expect(parseDescribe("abc1234", undefined)).toEqual({ version: "dev", commit: "abc1234", commits_since: 0 });
    expect(parseDescribe(undefined, "abc1234")).toEqual({ version: "dev", commit: "abc1234", commits_since: 0 });
    expect(parseDescribe(undefined, undefined)).toEqual({ version: "dev", commit: null, commits_since: 0 });
    expect(parseDescribe("  ", "")).toEqual({ version: "dev", commit: null, commits_since: 0 });
  });
});
