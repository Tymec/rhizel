import type { ActivityEntry } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { changeLines, entryWhat, reasonText, targetPath } from "../src/components/activityWords";
import { strings } from "../src/strings";

const calibrated = (data: Record<string, unknown>) =>
  entryWhat({ action: "node.calibrate", data } as unknown as ActivityEntry);

describe("calibration in Activity", () => {
  it("names the sensor in words, never by its id", () => {
    expect(calibrated({ entity_id: "ph" })).toBe("Calibrated pH");
    expect(calibrated({ entity_id: "soil_moisture" })).toBe("Calibrated soil moisture");
    expect(calibrated({})).toBe("Calibrated probe");
  });
});

const what = (action: string, data: Record<string, unknown>) => entryWhat({ action, data } as unknown as ActivityEntry);

describe("safety in Activity", () => {
  it("names probes and scopes in words, never by their ids", () => {
    expect(what("safety.maintenance", { scope: "leak_tray_1", minutes: 30 })).toBe(
      "Started safety maintenance on leak tray 1 (30 min)",
    );
    expect(what("safety.maintenance", { scope: "all_t1", minutes: 0 })).toBe(
      "Ended safety maintenance (all grow trays)",
    );
    expect(what("safety.test_mode", { action: "start", entity: "leak_t2_1" })).toBe(
      "Started probe test mode (Containment tray 1)",
    );
    expect(what("safety.test_record", { result: "failed", entity_id: "leak_floor" })).toBe(
      "Recorded failed monthly test for floor sentinel",
    );
  });
});

describe("plain words in Activity", () => {
  it("a custom reminder reads by its own words, or as Reminder, never as Custom", () => {
    expect(what("task.done", { kind: "custom", text: "Wipe the lid" })).toBe("Done: Wipe the lid");
    expect(what("task.done", { kind: "custom" })).toBe("Done: Reminder");
    expect(what("task.snooze", { kind: "custom", days: 1 })).toBe("Snoozed Reminder for 1 d");
  });

  it("a simulator's line names sensors in words", () => {
    expect(what("sim.inject", { what: "safety dry leak_tray_2" })).toBe("Simulated: safety dry leak tray 2");
    expect(what("sim.inject", { what: "water_temp 27" })).toBe("Simulated: water temperature 27");
  });
});

describe("areas in Activity", () => {
  it("a bulk move says how many things and which way", () => {
    expect(what("area.move", { count: 3 })).toBe("Moved 3 things to area");
    expect(what("area.move", { count: 1, out: true })).toBe("Took 1 thing out of areas");
  });
});

describe("where an Activity target opens", () => {
  it("an area opens its room page scrolled to the area", () => {
    expect(targetPath({ type: "area", id: "a1", label: "Grow shelf" }, "r1")).toBe("/places/r1#area-a1");
  });

  it("an area with no room known has no page", () => {
    expect(targetPath({ type: "area", id: "a1", label: "Grow shelf" })).toBeNull();
    expect(targetPath({ type: "area", id: "a1", label: "Grow shelf" }, null)).toBeNull();
  });

  it("other targets open as before", () => {
    expect(targetPath({ type: "plant", id: "p1", label: "Basil" }, "r1")).toBe("/plants/p1");
  });
});

describe("light readings in Activity", () => {
  it("say what was logged", () => {
    expect(what("env_reading.create", { metric: "lux", value: 900 })).toBe("Logged light");
    expect(what("env_reading.create", { metric: "probe_c", value: 25 })).toBe("Logged probe temperature");
    expect(what("env_reading.delete", { metric: "lux" })).toBe("Deleted a light reading");
  });

  it("link to what was read, and not to what is gone", () => {
    expect(targetPath({ type: "vessel", id: "v1", label: "Basil tray" })).toBe("/vessels/v1");
    expect(targetPath({ type: "system", id: "s1", label: "Tote" })).toBe("/systems/s1");
    expect(targetPath({ type: "area", id: "a1", label: "Shelf" }, "r1")).toBe("/places/r1#area-a1");
    expect(targetPath({ type: "plant", id: "p1", label: "Basil", gone: true })).toBeNull();
    expect(targetPath({ type: "equipment", id: "e1", label: "LED panel" })).toBe("/equipment/e1");
    expect(targetPath({ type: "equipment", id: "e1", label: "LED panel", gone: true })).toBeNull();
  });
});

describe("extras in Activity", () => {
  it("says which extra was switched", () => {
    expect(what("settings.update", { changes: { "extras.costs": [false, true] } })).toBe("Costs enabled");
    expect(what("settings.update", { changes: { "extras.nodes": [true, false] } })).toBe("Sensor nodes disabled");
    expect(what("settings.update", { changes: { timezone: ["a", "b"] } })).toBe("Changed settings");
  });
});

describe("generic field names stay generic", () => {
  it("a settings change on a button or icon field is not a pot setting", () => {
    const changes = { button: ["a", "b"], icon: ["x", "y"], trigger: ["p", "q"] };
    expect(changeLines({ changes }, "settings.update")).toEqual(["button: a → b", "icon: x → y", "trigger: p → q"]);
    expect(changeLines({ changes: { button: ["nothing", "watered"] } }, "node.pot")).toEqual([
      "Button: Nothing → Water or top up",
    ]);
    expect(changeLines({ changes: { icon: ["x", "y"] } }, "node_template.update")).toEqual(["Icon: x → y"]);
  });
});

describe("the node's button in Activity", () => {
  it("a logged press says what it logged, in the past tense", () => {
    expect(what("node.button", { result: "logged", kinds: ["water"] })).toBe("Watered with the button");
    expect(what("node.button", { result: "logged", kinds: ["top_up"] })).toBe("Topped up with the button");
    expect(what("node.button", { result: "logged", kinds: ["fertilize", "water"] })).toBe(
      "Fed and watered with the button",
    );
    expect(what("node.button", { result: "logged", kinds: ["mist"] })).toBe("Misted with the button");
    expect(what("node.button", { result: "logged", kinds: ["check"] })).toBe("Checked with the button");
  });

  it("an ignored press shows its reason", () => {
    expect(what("node.button", { result: "ignored", reason: "recent_log", minutes_ago: 1, kinds: ["water"] })).toBe(
      "Button ignored: already watered 1 min ago",
    );
    expect(what("node.button", { result: "ignored", reason: "recent_log", minutes_ago: 0, kinds: ["top_up"] })).toBe(
      "Button ignored: already topped up just now",
    );
    expect(what("node.button", { result: "ignored", reason: "newer_log", minutes_ago: 0, kinds: ["water"] })).toBe(
      "Button ignored: logged later in the app",
    );
  });
});

describe("node templates and pot settings in Activity", () => {
  it("template actions read plainly", () => {
    expect(what("node_template.create", { pot_type: "soil_pot" })).toBe("Added node template");
    expect(what("node_template.update", {})).toBe("Changed node template");
    expect(what("node_template.delete", { nodes: 0 })).toBe("Deleted node template");
    expect(what("node_template.delete", { nodes: 2 })).toBe("Deleted node template (2 nodes keep their own copy)");
    expect(what("node.apply_template", { template: { key: "soil_pot", name: "Soil pot" } })).toBe(
      "Applied the node template Soil pot",
    );
    expect(what("node.pot", {})).toBe("Changed pot node settings");
  });

  it("a settings change shows its before and after in words, never as JSON", () => {
    const lines = changeLines(
      {
        changes: {
          trigger: [{ mode: "off" }, { mode: "after_days", days: 3 }],
          button: ["nothing", "watered"],
          ports: [
            { a: "moisture", b: "none" },
            { a: "float", b: "water_temp" },
          ],
          report_s: [10800, 3600],
        },
      },
      "node.pot",
    );
    expect(lines).toEqual([
      "When it's due: Off → After 3 d",
      "Button: Nothing → Water or top up",
      "Ports: A Moisture probe, B Nothing plugged in → A Water level float, B Water temperature",
      "Wake every: 3 h → 1 h",
    ]);
  });

  it("the dry level answer reads in words", () => {
    expect(what("plant.dry_level", { answer: "accept", pct: 35 })).toBe("Dry level set to 35 %");
    expect(what("plant.dry_level", { answer: "dismiss", pct: 35 })).toBe("Turned down a dry level of 35 %");
  });
});

describe("why", () => {
  it("is the assistant's words as they are, even when they match a code word", () => {
    for (const text of ["cleared", "newer_log", "ph"]) expect(reasonText({ text })).toBe(text);
  });
  it("still reads an automation's values", () => {
    expect(reasonText({ metric: "ph", cleared: true })).toBe(strings.activity.cleared("pH"));
    expect(reasonText({ metric: "ph", value: 6.9, range: { min: 5.8, max: 6.3 } })).toBe(
      "pH 6.9 is above the target 5.8 – 6.3",
    );
    expect(reasonText(null)).toBeNull();
    expect(reasonText({})).toBeNull();
  });
});
