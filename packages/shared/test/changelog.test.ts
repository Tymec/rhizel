import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareVersions, isNewer, parseChangelog, releasesToShow } from "../src/index.js";

const EXAMPLE = `# Changelog

## Coming next

- Leaving with a key you haven't copied now asks first.

## 0.2.0 — 2026-12-01

- The version and a changelog in Settings.
- A calm note after an upgrade.

## 0.1.0 — 2026-11-25

- Plants, rooms, systems and propagation.
`;

describe("parseChangelog", () => {
  it("reads the upcoming lines and the releases, newest first", () => {
    expect(parseChangelog(EXAMPLE)).toEqual({
      upcoming: ["Leaving with a key you haven't copied now asks first."],
      releases: [
        {
          version: "0.2.0",
          date: "2026-12-01",
          items: ["The version and a changelog in Settings.", "A calm note after an upgrade."],
        },
        { version: "0.1.0", date: "2026-11-25", items: ["Plants, rooms, systems and propagation."] },
      ],
    });
  });

  it("an empty or missing Coming next is no upcoming lines", () => {
    expect(
      parseChangelog(EXAMPLE.replace("- Leaving with a key you haven't copied now asks first.\n", "")).upcoming,
    ).toEqual([]);
    expect(parseChangelog(EXAMPLE.replace(/## Coming next\n\n- .*\n\n/, "")).upcoming).toEqual([]);
    expect(parseChangelog("# Changelog\n")).toEqual({ upcoming: [], releases: [] });
  });

  it("refuses anything outside the shape, naming the line", () => {
    const swapped = EXAMPLE.replace("## 0.2.0", "## 0.0.9");
    expect(() => parseChangelog(swapped)).toThrow(/line \d+/);
    expect(() => parseChangelog(EXAMPLE.replace("2026-12-01", "1 Dec 2026"))).toThrow(/line 7/);
    expect(() => parseChangelog(EXAMPLE.replace("## 0.2.0 — ", "## 0.2 — "))).toThrow(/line 7/);
    expect(() => parseChangelog(EXAMPLE.replace("- Plants, rooms, systems and propagation.\n", ""))).toThrow(/0\.1\.0/);
    expect(() => parseChangelog(`${EXAMPLE}\nA stray paragraph.\n`)).toThrow(/line 16/);
    expect(() => parseChangelog(EXAMPLE.replace("## Coming next", "## Later"))).toThrow(/line 3/);
    expect(() => parseChangelog(EXAMPLE.replace("## 0.1.0", "## 0.2.0"))).toThrow(/line \d+/);
  });

  it("the repo's CHANGELOG.md is in the shape", () => {
    const md = readFileSync(new URL("../../../CHANGELOG.md", import.meta.url), "utf8");
    expect(() => parseChangelog(md)).not.toThrow();
  });
});

describe("compareVersions", () => {
  it("compares X.Y.Z numerically", () => {
    expect(compareVersions("0.10.0", "0.9.1")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.1.2", "0.2.0")).toBeLessThan(0);
    expect(isNewer("0.2.0", "0.1.0")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
  });
});

describe("releasesToShow (What's new)", () => {
  const log = parseChangelog(`# Changelog

## 0.3.0 — 2026-12-09

- C

## 0.2.0 — 2026-12-01

- B

## 0.1.0 — 2026-11-25

- A
`);
  const versions = (running: string, seen: string | null) => releasesToShow(log, running, seen).map((r) => r.version);

  it("every release after the last one seen, up to the running one, newest first", () => {
    expect(versions("0.3.0", "0.1.0")).toEqual(["0.3.0", "0.2.0"]);
    expect(versions("0.2.0", "0.1.0")).toEqual(["0.2.0"]);
  });
  it("nothing when already seen, on a dev build, or when this app's changelog doesn't know the running version", () => {
    expect(versions("0.3.0", "0.3.0")).toEqual([]);
    expect(versions("dev", null)).toEqual([]);
    expect(versions("0.4.0", "0.1.0")).toEqual([]); // an older cached app: wait for the new one rather than mark seen
  });
  it("first release on an install with history: just the running one", () => {
    expect(versions("0.2.0", null)).toEqual(["0.2.0"]);
  });
});
