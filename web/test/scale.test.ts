import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Style guide: one scale for spacing, text and corners, and colours that stay readable in every colour scheme.
const css = readFileSync(join(__dirname, "../src/styles/base.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Vars = Record<string, string>;
/** The custom properties of the block that starts with exactly this selector. */
function block(selector: string): Vars {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return {};
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const root = block(":root");
const PALETTES = ["default", "terracotta", "slate", "moss", "espresso", "heather"];
const attr = (p: string) => (p === "default" ? "" : `[data-palette="${p}"]`);

function scheme(palette: string, mode: "light" | "dark"): Vars {
  const own = palette === "default" ? {} : block(`:root${attr(palette)}`);
  if (mode === "dark") return { ...root, ...own };
  const light = palette === "default" ? {} : block(`:root[data-theme="light"]${attr(palette)}`);
  return { ...root, ...own, ...block(':root[data-theme="light"]'), ...light };
}

type Rgb = [number, number, number];
/** Resolves var(), hex and color-mix(in srgb, a N%, b). */
function color(value: string, vars: Vars): Rgb {
  const v = value.trim().replace(/var\((--[\w-]+)\)/g, (_, n: string) => vars[n] ?? `missing ${n}`);
  if (v.includes("var(")) return color(v, vars);
  const mix = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(v);
  if (mix) {
    const [a, b, share] = [color(mix[1]!, vars), color(mix[3]!, vars), Number(mix[2]) / 100];
    return a.map((x, i) => x * share + b[i]! * (1 - share)) as Rgb;
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(v)?.[1];
  if (!hex) throw new Error(`not a colour: ${value} → ${v}`);
  return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("the scale", () => {
  it("has one set of steps for spacing, text and corners", () => {
    const px = (names: string[]) => names.map((n) => root[n]);
    expect(px(["--s2", "--s4", "--s8", "--s12", "--s16", "--s20", "--s24", "--s40", "--s48", "--s64"])).toEqual(
      ["2px", "4px", "8px", "12px", "16px", "20px", "24px", "40px", "48px", "64px"], // biome-ignore format: one line per scale
    );
    expect(px(["--t12", "--t14", "--t15", "--t16", "--t18", "--t20", "--t26", "--t34"])).toEqual(
      ["12px", "14px", "15px", "16px", "18px", "20px", "26px", "34px"], // biome-ignore format: one line per scale
    );
    expect(px(["--r8", "--r12", "--r16", "--r20", "--r-round"])).toEqual(["8px", "12px", "16px", "20px", "999px"]);
    expect(px(["--h", "--row"])).toEqual(["44px", "60px"]);
  });

  it("keeps the older names only as other names for a step", () => {
    const old = Object.entries(root).filter(([n]) => /^--(fs-|r-(?!round)|radius)/.test(n));
    expect(old.length).toBeGreaterThan(10);
    expect(old.filter(([, v]) => !/^var\(--(t\d+|r\d+|r-round)\)$/.test(v))).toEqual([]);
  });

  it("looks the same when light comes from the system and when it is chosen", () => {
    for (const p of PALETTES)
      expect(block(`:root:not([data-theme="dark"])${attr(p)}`), p).toEqual(
        block(`:root[data-theme="light"]${attr(p)}`),
      );
  });
});

describe.each(PALETTES.flatMap((p) => [[p, "light"] as const, [p, "dark"] as const]))("%s, %s", (palette, mode) => {
  const vars = scheme(palette, mode);
  const ratio = (a: string, b: string) => contrast(color(`var(${a})`, vars), color(`var(${b})`, vars));

  it.each([
    ["--text", ["--bg", "--surface", "--field", "--hover", "--soft", "--warn-bg", "--danger-bg"]],
    ["--muted", ["--bg", "--surface", "--field", "--hover"]],
    ["--accent-strong", ["--bg", "--surface", "--soft"]],
    ["--accent-text", ["--accent"]],
    ["--warn", ["--bg", "--surface", "--warn-bg"]],
    ["--danger", ["--surface", "--danger-bg"]],
    ["--danger-solid-text", ["--danger-solid"]],
  ])("%s is readable on what it stands on", (text, grounds) => {
    const low = grounds.map((g) => [g, Math.round(ratio(text, g) * 100) / 100] as const).filter(([, r]) => r < 4.5);
    expect(low).toEqual([]);
  });

  it("the edge of a control stands out", () => {
    for (const g of ["--bg", "--surface", "--field"]) expect(ratio("--outline", g), g).toBeGreaterThanOrEqual(3);
  });
});
