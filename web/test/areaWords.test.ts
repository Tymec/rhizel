import { describe, expect, it } from "vitest";
import { strings } from "../src/strings";

describe("area words", () => {
  it("room meta leads with the areas and stays Empty when nothing is there", () => {
    expect(strings.places.roomMeta(4, 4, 0, 2)).toBe("2 areas · 4 systems · 4 vessels");
    expect(strings.places.roomMeta(1, 0, 0)).toBe("1 system");
    expect(strings.places.roomMeta(0, 0, 0)).toBe("Empty");
    expect(strings.places.roomMeta(1, 0, 0, 0, 1)).toBe("1 pot");
    expect(strings.places.roomMeta(3, 0, 1, 0, 2)).toBe("2 pots · 1 system · 1 plant");
    expect(strings.places.summary(1, 3, 0, 2, 2)).toBe("1 room · 2 pots · 1 system · 0 vessels · 2 plants");
  });

  it("the delete ask names what stays and the lights", () => {
    expect(strings.areas.deleteBody(4, "Grow room", true)).toBe(
      "Its 4 things stay in Grow room. Lights set on it keep lighting them.",
    );
    expect(strings.areas.deleteBody(1, "Grow room", false)).toBe("Its 1 thing stays in Grow room.");
    expect(strings.areas.deleteBody(0, "Grow room", false)).toBe("Nothing stands there now.");
  });

  it("the move words agree with the count", () => {
    expect(strings.areas.moved(3, "Windowsill")).toBe("Moved 3 things to Windowsill");
    expect(strings.areas.moved(1, null)).toBe("Took 1 thing out of areas");
    expect(strings.areas.moveTitle(1)).toBe("Move 1 thing");
    expect(strings.areas.moveTitle(3)).toBe("Move 3 things");
    expect(strings.areas.things(2)).toBe("2 things");
  });
});
