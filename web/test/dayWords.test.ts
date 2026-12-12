import { describe, expect, it } from "vitest";
import { strings } from "../src/strings";

describe("a plant's age", () => {
  it("names the first day instead of day 0", () => {
    expect(strings.plants.day(0)).toBe("first day");
    expect(strings.plants.day(34)).toBe("day 34");
    expect(strings.propagation.batchDay(0)).toBe("first day");
    expect(strings.propagation.batchDay(34)).toBe("day 34");
    expect(strings.propagation.batchRow(2, 4, 0)).toBe("2 of 4 sprouted · first day");
  });
});
