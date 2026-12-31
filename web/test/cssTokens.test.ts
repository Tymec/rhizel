import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Style guide §2: font sizes and radii come from the tokens in base.css, never raw values.
const src = join(__dirname, "../src");
const sheets = [
  ...readdirSync(join(src, "styles")).map((f) => join(src, "styles", f)),
  join(src, "feedback/feedback.css"),
].filter((f) => f.endsWith(".css"));

const raw = (prop: string, ok: RegExp) =>
  sheets.flatMap((f) =>
    readFileSync(f, "utf8")
      .split("\n")
      .map((line, i) => ({ line: line.trim(), at: `${f.slice(src.length + 1)}:${i + 1}` }))
      .filter(({ line }) => line.startsWith(`${prop}:`))
      .filter(
        ({ line }) =>
          !line
            .slice(prop.length + 1)
            .replace(";", "")
            .trim()
            .split(/\s+/)
            .every((v) => ok.test(v)),
      )
      .map(({ at, line }) => `${at} ${line}`),
  );

describe("stylesheet tokens", () => {
  it("every font-size is a text token", () => {
    expect(raw("font-size", /^(var\(--(fs-[a-z0-9]+|t[0-9]+)\)|inherit|[0-9.]+em)$/)).toEqual([]);
  });

  it("every border-radius is a radius token", () => {
    expect(raw("border-radius", /^(var\(--(r-[a-z]+|r[0-9]+|radius|radius-tile)\)|0|50%|inherit)$/)).toEqual([]);
  });
});
