import { beforeEach, describe, expect, it } from "vitest";
import { migrateLegacyKeys } from "../src/legacyStorage";

describe("migrateLegacyKeys", () => {
  beforeEach(() => localStorage.clear());

  it("moves hc- keys to rz- keys", () => {
    localStorage.setItem("hc-appearance", "dark");
    localStorage.setItem("hc-push-device", "dev-1");
    migrateLegacyKeys();
    expect(localStorage.getItem("rz-appearance")).toBe("dark");
    expect(localStorage.getItem("rz-push-device")).toBe("dev-1");
    expect(localStorage.getItem("hc-appearance")).toBeNull();
  });

  it("keeps an existing rz- value", () => {
    localStorage.setItem("hc-today-group", "time");
    localStorage.setItem("rz-today-group", "task");
    migrateLegacyKeys();
    expect(localStorage.getItem("rz-today-group")).toBe("task");
    expect(localStorage.getItem("hc-today-group")).toBeNull();
  });
});
