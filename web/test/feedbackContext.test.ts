import { FEEDBACK_LIMITS, FeedbackContextSchema } from "@rhizel/shared";
import { afterEach, describe, expect, it } from "vitest";
import { recentConsole, startConsoleLog } from "../src/feedback/consoleLog";
import { buildContext } from "../src/feedback/context";
import { setMedia } from "./media";

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  setMedia({});
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

describe("console catcher", () => {
  it("records an Error with level and name: message", () => {
    stop = startConsoleLog();
    console.error(new Error("x"));
    const e = recentConsole().at(-1);
    expect(e?.level).toBe("error");
    expect(e?.message).toContain("Error: x");
  });

  it("records warnings", () => {
    stop = startConsoleLog();
    console.warn("careful", 3);
    expect(recentConsole().at(-1)).toMatchObject({ level: "warn", message: "careful 3" });
  });

  it("keeps the last 20 of 25", () => {
    stop = startConsoleLog();
    for (let i = 0; i < 25; i++) console.error(`e${i}`);
    const all = recentConsole();
    expect(all).toHaveLength(FEEDBACK_LIMITS.consoleEntries);
    expect(all[0]?.message).toBe("e5");
    expect(all.at(-1)?.message).toBe("e24");
  });

  it("catches unhandledrejection", () => {
    stop = startConsoleLog();
    const ev = new Event("unhandledrejection") as Event & { reason?: unknown };
    ev.reason = new Error("nope");
    window.dispatchEvent(ev);
    expect(recentConsole().at(-1)?.message).toContain("nope");
  });

  it("catches window error events", () => {
    stop = startConsoleLog();
    window.dispatchEvent(new ErrorEvent("error", { message: "boom" }));
    expect(recentConsole().at(-1)?.message).toContain("boom");
  });

  it("survives circular objects and symbols, and cuts long messages", () => {
    stop = startConsoleLog();
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => console.error(a, Symbol("s"))).not.toThrow();
    console.error("y".repeat(5000));
    expect(recentConsole().at(-1)?.message.length).toBe(FEEDBACK_LIMITS.consoleMessage);
  });

  it("never cuts an emoji in half", () => {
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    const max = FEEDBACK_LIMITS.consoleMessage;
    stop = startConsoleLog();
    console.error(`${"y".repeat(max - 1)}\u{1F331}`);
    console.error({ k: `${"y".repeat(max - 7)}\u{1F331}` });
    console.error([`${"y".repeat(max)}\u{1F331}`.slice(1)]);
    const all = recentConsole();
    expect(all).toHaveLength(3);
    for (const e of all) {
      expect(lone.test(e.message), JSON.stringify(e.message.slice(-4))).toBe(false);
      expect(e.message.length).toBeLessThanOrEqual(max);
      expect(e.message.length).toBeGreaterThanOrEqual(max - 1);
    }
  });

  it("does not double-wrap on a second start", () => {
    stop = startConsoleLog();
    const again = startConsoleLog();
    console.error("once");
    expect(recentConsole().filter((e) => e.message === "once")).toHaveLength(1);
    again();
    stop = undefined;
  });

  it("stop restores console and listeners and clears the buffer", () => {
    const origError = console.error;
    const origWarn = console.warn;
    const s = startConsoleLog();
    console.error("old");
    s();
    expect(console.error).toBe(origError);
    expect(console.warn).toBe(origWarn);
    expect(recentConsole()).toHaveLength(0);
    window.dispatchEvent(new ErrorEvent("error", { message: "late" }));
    const ev = new Event("unhandledrejection") as Event & { reason?: unknown };
    ev.reason = "late";
    window.dispatchEvent(ev);
    expect(recentConsole()).toHaveLength(0);
  });

  it("a stale stop leaves a newer catcher intact", () => {
    const s1 = startConsoleLog();
    s1();
    stop = startConsoleLog();
    s1();
    console.error("still here");
    expect(recentConsole().at(-1)?.message).toBe("still here");
  });

  it("when wrapped over, stop leaves the outer wrapper and records nothing more", () => {
    const origError = console.error;
    const s = startConsoleLog();
    const ours = console.error;
    const outer = (...a: unknown[]) => ours(...a);
    console.error = outer;
    s();
    expect(console.error).toBe(outer);
    console.error("after");
    expect(recentConsole()).toHaveLength(0);
    console.error = origError;
  });

  it("trims V8 stacks past the header and keeps 3 frames elsewhere", () => {
    stop = startConsoleLog();
    const v8 = new Error("m");
    v8.stack = "Error: m\n  at a\n  at b\n  at c\n  at d";
    console.error(v8);
    expect(recentConsole().at(-1)?.message).toBe("Error: m\n  at a\n  at b\n  at c");
    const ff = new Error("m");
    ff.stack = "a@x:1\nb@x:2\nc@x:3\nd@x:4";
    console.error(ff);
    expect(recentConsole().at(-1)?.message).toBe("Error: m\na@x:1\nb@x:2\nc@x:3");
  });

  it("trims V8 stacks for multi-line and empty messages", () => {
    stop = startConsoleLog();
    const multi = new Error("a\nb");
    multi.stack = "Error: a\nb\n  at f\n  at g\n  at h\n  at i";
    console.error(multi);
    expect(recentConsole().at(-1)?.message).toBe("Error: a\nb\n  at f\n  at g\n  at h");
    const empty = new Error("");
    empty.stack = "Error\n  at f\n  at g\n  at h\n  at i";
    console.error(empty);
    expect(recentConsole().at(-1)?.message).toBe("Error\n  at f\n  at g\n  at h");
  });

  it("an empty message doesn't eat the start of a Firefox frame", () => {
    stop = startConsoleLog();
    const ff = new Error("");
    ff.stack = "ErrorBoundary@http://x/a.js:1:1\nb@x:2\nc@x:3\nd@x:4";
    console.error(ff);
    expect(recentConsole().at(-1)?.message).toBe("Error\nErrorBoundary@http://x/a.js:1:1\nb@x:2\nc@x:3");
  });

  it("doesn't walk the whole of a huge object", () => {
    stop = startConsoleLog();
    const huge: Record<string, unknown> = {};
    for (let i = 0; i < 100_000; i++) huge[`k${i}`] = i;
    let hit = false;
    Object.defineProperty(huge, "k50000", {
      enumerable: true,
      get() {
        hit = true;
        return 1;
      },
    });
    console.error(huge);
    const msg = recentConsole().at(-1)?.message ?? "";
    expect(msg.startsWith('{"k0":0,')).toBe(true);
    expect(msg.length).toBeLessThanOrEqual(FEEDBACK_LIMITS.consoleMessage);
    expect(hit).toBe(false);
  });

  it("skips empty error events", () => {
    stop = startConsoleLog();
    window.dispatchEvent(new ErrorEvent("error"));
    expect(recentConsole()).toHaveLength(0);
  });
});

describe("buildContext", () => {
  it("fills route, viewport, theme and parses", () => {
    history.pushState({}, "", "/plants?x=1");
    document.documentElement.dataset.theme = "light";
    localStorage.setItem("rz-appearance", "light");
    const c = buildContext({ appVersion: "0.9.0", captureError: "no screen" });
    expect(c.route).toBe("/plants?x=1");
    expect(c.viewport).toEqual({ w: window.innerWidth, h: window.innerHeight });
    expect(c.theme).toEqual({ resolved: "light", appearance: "light" });
    expect(c.capture_error).toBe("no screen");
    expect(c.app_version).toBe("0.9.0");
    expect(FeedbackContextSchema.safeParse(c).success).toBe(true);
  });

  it("follows prefers-color-scheme when no theme is chosen", () => {
    setMedia({ "(prefers-color-scheme: light)": true });
    expect(buildContext({ appVersion: "1" }).theme).toEqual({ resolved: "light", appearance: "system" });
    setMedia({});
    expect(buildContext({ appVersion: "1" }).theme.resolved).toBe("dark");
  });

  it("cuts a long capture error without leaving half an emoji", () => {
    const c = buildContext({ appVersion: "1", captureError: `${"z".repeat(499)}\u{1F331}` });
    expect(c.capture_error).toBe("z".repeat(499));
  });

  it("cuts long capture errors and user agents so it still parses", () => {
    const c = buildContext({ appVersion: "1", captureError: "z".repeat(900) });
    expect(c.capture_error).toHaveLength(500);
    expect(FeedbackContextSchema.safeParse(c).success).toBe(true);
  });
});
