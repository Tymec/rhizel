import { describe, expect, it } from "vitest";
import { ACTIVITY_ACTIONS } from "../src/activity.js";
import { isUndoAction, UNDO_ACTIONS, UNDO_MESSAGES, UndoQuerySchema, UndoSchema, wordList } from "../src/undo.js";

describe("undo", () => {
  it("covers nine kinds of change, all of them real ones", () => {
    expect(UNDO_ACTIONS).toHaveLength(9);
    for (const a of UNDO_ACTIONS) expect(ACTIVITY_ACTIONS).toContain(a);
    expect(isUndoAction("plant.move")).toBe(true);
    expect(isUndoAction("change.undo")).toBe(false);
  });

  it("lists things the way a person would", () => {
    expect(wordList([])).toBe("");
    expect(wordList(["1 note"])).toBe("1 note");
    expect(wordList(["1 note", "2 photos"])).toBe("1 note and 2 photos");
    expect(wordList(["1 note", "2 photos", "a harvest"])).toBe("1 note, 2 photos and a harvest");
  });

  it("says no in sentences, with the change's own way back where it has one", () => {
    expect(UNDO_MESSAGES.tooOld).toBe("Undo is for the last 7 days.");
    for (const a of UNDO_ACTIONS) expect(UNDO_MESSAGES.instead(a)).toMatch(/^To .*\.$/);
    expect(UNDO_MESSAGES.noUndo("equipment.retire")).toContain("Restore the equipment");
    expect(UNDO_MESSAGES.noUndo("location.create")).toBe("This kind of change can't be undone.");
  });

  it("the query takes all=true or false only, the body nothing unknown", () => {
    expect(UndoQuerySchema.parse({})).toEqual({ all: false });
    expect(UndoQuerySchema.parse({ all: "true" })).toEqual({ all: true });
    expect(UndoQuerySchema.safeParse({ all: "1" }).success).toBe(false);
    expect(UndoSchema.parse({})).toEqual({});
    expect(UndoSchema.safeParse({ force: true }).success).toBe(false);
  });
});
