import { afterEach, describe, expect, it, vi } from "vitest";
import { getAppearance, setAppearance } from "../src/theme";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("appearance", () => {
  it("applies and remembers the appearance", () => {
    setAppearance("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(getAppearance()).toBe("light");
    setAppearance("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(getAppearance()).toBe("system");
  });

  it("survives blocked storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(getAppearance()).toBe("system");
    expect(() => setAppearance("dark")).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
