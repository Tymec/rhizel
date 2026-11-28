import { describe, expect, it } from "vitest";
import type { TaskView } from "../src/care.js";
import { digestMessage, digestTimeFor, inQuietHours, localClock } from "../src/notify.js";
import type { AlertView } from "../src/sensors.js";
import { SettingsPatchSchema } from "../src/settings.js";

const Q = { from: "22:00", to: "07:00" };
const today = "2026-11-23";
const task = (id: string, kind: TaskView["kind"], late: number, over: Partial<TaskView> = {}): TaskView => ({
  id,
  kind,
  text: null,
  scope: { type: "system", id: "s", name: "DWC tote A", room: "Spare room" },
  due: today,
  state: "overdue",
  late_days: late,
  hint: null,
  litres: null,
  source: "rule",
  settling: null,
  ...over,
});
const opts = (escalateAfter: number | null) => ({ baseUrl: "https://h.test", escalateAfter, today });

describe("notify", () => {
  it("quiet hours wrap midnight", () => {
    expect(inQuietHours("23:30", Q)).toBe(true);
    expect(inQuietHours("06:59", Q)).toBe(true);
    expect(inQuietHours("07:00", Q)).toBe(false);
    expect(inQuietHours("21:59", Q)).toBe(false);
    expect(inQuietHours("14:00", { from: "13:00", to: "15:00" })).toBe(true);
    expect(inQuietHours("12:00", null)).toBe(false);
  });

  it("a digest inside quiet hours waits for the end", () => {
    expect(digestTimeFor("06:00", Q)).toBe("07:00");
    expect(digestTimeFor("08:00", Q)).toBe("08:00");
    expect(digestTimeFor("23:00", Q)).toBe("07:00");
    expect(digestTimeFor("23:00", null)).toBe("23:00");
  });

  it("local time across DST", () => {
    expect(localClock(new Date("2026-10-25T07:00:00Z"), "Europe/Warsaw")).toEqual({
      date: "2026-10-25",
      time: "08:00",
    });
    expect(localClock(new Date("2027-03-28T06:00:00Z"), "Europe/Warsaw")).toEqual({
      date: "2027-03-28",
      time: "08:00",
    });
    expect(localClock(new Date("2026-11-22T23:30:00Z"), "Europe/Warsaw")).toEqual({
      date: "2026-11-23",
      time: "00:30",
    });
  });

  it("digest words", () => {
    const tasks = [
      task("rule:a", "top_up", 2),
      task("rule:b", "reading", 0),
      task("t1", "custom", 0, { text: "Open the vents", scope: { type: "vessel", id: "v", name: "Tray", room: "R" } }),
    ];
    const m = digestMessage(tasks, opts(3))!;
    expect(m.title).toBe("3 to do today");
    expect(m.body.split("\n")).toEqual([
      "Top up · DWC tote A · 2 d late",
      "Reading · DWC tote A · due today",
      "Open the vents · Tray · due today",
    ]);
    expect(m).toMatchObject({ level: "normal", url: "https://h.test/", tag: `digest-${today}` });
    expect(m.actions).toBeUndefined();
    const w = digestMessage(tasks, opts(2))!;
    expect(w.title).toBe("3 to do today · 1 late");
    expect(w.level).toBe("warning");
    expect(digestMessage(tasks, opts(null))!.level).toBe("normal");
  });

  it("many tasks group by place", () => {
    const at = (name: string) => ({ scope: { type: "system" as const, id: name, name, room: "R" } });
    const tasks = [
      task("1", "reservoir_change", 4, at("Strawberry tower")),
      task("2", "top_up", 3, at("DWC tote A")),
      task("3", "reading", 0, at("DWC tote A")),
      task("4", "mist", 0, at("Seed tray")),
      task("5", "water", 0, at("Monstera")),
      task("6", "water", 0, at("Calathea")),
      task("7", "fertilize", 0, at("Monstera")),
      task("8", "rotate", 0, at("Calathea")),
      task("9", "check", 0, at("Seed tray")),
      task("10", "custom", 0, { ...at("Seed tray"), text: "Open the vents" }),
    ];
    const m = digestMessage(tasks, opts(3))!;
    expect(m.title).toBe("10 to do today · 2 late");
    expect(m.body.split("\n")).toEqual([
      "Strawberry tower: Nutrient change (4 d late)",
      "DWC tote A: Top up (3 d late), Reading",
      "Seed tray: Mist, Check, Open the vents",
      "Monstera: Water, Feed",
      "Calathea: Water, Turn pot",
    ]);
  });

  it("more than eight places show eight lines", () => {
    const tasks = Array.from({ length: 12 }, (_, i) =>
      task(`rule:${i}`, "clean", 0, { scope: { type: "system", id: `s${i}`, name: `Place ${i}`, room: "R" } }),
    );
    const lines = digestMessage(tasks, opts(3))!.body.split("\n");
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe("Place 0: Clean");
    expect(lines.at(-1)).toBe("+4 more");
  });

  it("long lines are cut so the digest fits in a push", () => {
    const long = "Wipe the condensation off the lid and check the roots for slime ".repeat(4);
    const tasks = Array.from({ length: 30 }, (_, i) =>
      task(`t:${i}`, "custom", 0, {
        text: long,
        scope: { type: "system", id: `s${i % 10}`, name: `Place ${i % 10}`, room: "R" },
      }),
    );
    const lines = digestMessage(tasks, opts(3))!.body.split("\n");
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(120);
    expect(lines[0]).toMatch(/^Place 0: Wipe .*…$/);
    expect(new TextEncoder().encode(lines.join("\n")).length).toBeLessThan(2500);
  });

  it("five tasks stay one per line", () => {
    const tasks = Array.from({ length: 5 }, (_, i) => task(`rule:${i}`, "clean", 0));
    expect(digestMessage(tasks, opts(3))!.body.split("\n")).toEqual(Array(5).fill("Clean · DWC tote A · due today"));
  });

  it("one task links to it with buttons", () => {
    const one = digestMessage([task("rule:x", "clean", 0)], opts(3))!;
    expect(one.title).toBe("1 to do today");
    expect(one.url).toBe("https://h.test/?task=rule%3Ax");
    expect(one.actions).toEqual([
      { action: "done", title: "Done", post: "/api/tasks/rule:x/done", body: {} },
      { action: "snooze", title: "Snooze 1 d", post: "/api/tasks/rule:x/snooze", body: { days: 1 } },
    ]);
    expect(digestMessage([task("rule:y", "top_up", 0)], opts(3))!.actions?.map((a) => a.action)).toEqual(["snooze"]);
    expect(digestMessage([], opts(3))).toBeNull();
  });

  it("settings validate", () => {
    expect(SettingsPatchSchema.safeParse({ digest_time: "24:00" }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ quiet_hours: { from: "08:00", to: "08:00" } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ escalate_after_days: 0 }).success).toBe(false);
    expect(
      SettingsPatchSchema.safeParse({ digest_time: null, quiet_hours: null, escalate_after_days: null }).success,
    ).toBe(true);
    expect(
      SettingsPatchSchema.safeParse({ digest_time: "07:30", quiet_hours: Q, escalate_after_days: 5 }).success,
    ).toBe(true);
  });
});

describe("digest with open alerts", () => {
  const alert = (o: Partial<AlertView> = {}): AlertView => ({
    id: "a1",
    scope: { type: "system", id: "s1", name: "Pepper bucket", system_ids: ["s1"] },
    kind: "out_of_range",
    metric: "water_c",
    severity: "critical",
    opened_at: "2026-11-23T05:00:00Z",
    closed_at: null,
    acked_at: null,
    value: 26.4,
    limit: 26,
    test: false,
    ...o,
  });
  it("alerts go first, urgent ones marked", () => {
    const m = digestMessage([task("t1", "top_up", 1)], {
      ...opts(3),
      alerts: [alert({ severity: "warning", value: 24.6, limit: 24, id: "a2" }), alert()],
    })!;
    expect(m.body.split("\n").slice(0, 2)).toEqual([
      "Urgent · water is 26.4 °C (limit 26) · Pepper bucket",
      "water is 24.6 °C (limit 24) · Pepper bucket",
    ]);
    expect(m.title).toBe("1 to do today · 2 alerts");
    expect(m.level).toBe("warning");
  });
  it("is sent for alerts alone", () => {
    const m = digestMessage([], { ...opts(3), alerts: [alert({ severity: "warning" })] })!;
    expect(m.title).toBe("1 alert open");
    expect(m.url).toBe("https://h.test/alerts");
  });
  it("nothing at all is no digest", () => {
    expect(digestMessage([], { ...opts(3), alerts: [] })).toBeNull();
  });
});
