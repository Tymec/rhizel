import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getAppearance,
  getPalette,
  getPhotoFit,
  setAppearance,
  setPalette,
  setPhotoFit,
  THEME_COLORS,
} from "../src/theme";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.palette;
  delete document.documentElement.dataset.photoFit;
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

  it("paints the phone's bars in the page colour of the chosen appearance", () => {
    document.head.innerHTML = `
      <meta name="theme-color" content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)" />
      <meta name="theme-color" content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)" />`;
    const metas = () =>
      [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => [
        m.content,
        m.getAttribute("media"),
      ]);
    setAppearance("light");
    expect(metas()).toEqual([
      [THEME_COLORS.light, null],
      [THEME_COLORS.light, null],
    ]);
    setAppearance("system");
    expect(metas()).toEqual([
      [THEME_COLORS.light, "(prefers-color-scheme: light)"],
      [THEME_COLORS.dark, "(prefers-color-scheme: dark)"],
    ]);
    document.head.innerHTML = "";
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

describe("color scheme palette", () => {
  it("defaults to default and remembers chosen palettes", () => {
    expect(getPalette()).toBe("default");
    expect(document.documentElement.dataset.palette).toBeUndefined();
    setPalette("terracotta");
    expect(document.documentElement.dataset.palette).toBe("terracotta");
    expect(getPalette()).toBe("terracotta");
    setPalette("default");
    expect(document.documentElement.dataset.palette).toBeUndefined();
    expect(getPalette()).toBe("default");
  });

  it("ignores unknown stored values and survives blocked storage", () => {
    localStorage.setItem("rz-palette", "neon-pink");
    expect(getPalette()).toBe("default");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(getPalette()).toBe("default");
    expect(() => setPalette("slate")).not.toThrow();
    expect(document.documentElement.dataset.palette).toBe("slate");
  });
});

describe("photo fit", () => {
  it("defaults to fill and remembers fit and stretch", () => {
    expect(getPhotoFit()).toBe("fill");
    expect(document.documentElement.dataset.photoFit).toBeUndefined();
    setPhotoFit("fit");
    expect(document.documentElement.dataset.photoFit).toBe("fit");
    expect(getPhotoFit()).toBe("fit");
    setPhotoFit("stretch");
    expect(document.documentElement.dataset.photoFit).toBe("stretch");
    expect(getPhotoFit()).toBe("stretch");
    setPhotoFit("fill");
    expect(document.documentElement.dataset.photoFit).toBeUndefined();
    expect(getPhotoFit()).toBe("fill");
  });

  it("ignores unknown stored values and survives blocked storage", () => {
    localStorage.setItem("rz-photo-fit", "zoom");
    expect(getPhotoFit()).toBe("fill");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(getPhotoFit()).toBe("fill");
    expect(() => setPhotoFit("stretch")).not.toThrow();
    expect(document.documentElement.dataset.photoFit).toBe("stretch");
  });
});
