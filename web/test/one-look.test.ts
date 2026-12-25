import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import allowed from "./one-look.counts.json";

// Style guide, "The check": every screen is built from the shared parts, on the one scale, in the same words.
// What isn't yet is counted per file in one-look.counts.json. A count can only go down, and a new file starts at 0.
const SRC = join(__dirname, "../src");
type Counts = Record<string, number>;

/** The parts themselves: the only files that draw a control. */
const PARTS =
  /^components\/(parts\/|(kit|fields|Switch|Stepper|Sheet|TimeField|DateField|Toast|ActionMenu|PhotoInput)\.tsx$)/;

const rawControls = (source: string) => [...source.matchAll(/<(button|select|input|textarea)\b/g)].length;

const SPACE = [0, 2, 4, 8, 12, 16, 20, 24, 40, 48, 64];
const TEXT = [12, 14, 15, 16, 18, 20, 26, 34];
const CORNER = [0, 8, 12, 16, 20, 999];
const STEPS: [RegExp, number[]][] = [
  [/^(margin|padding)(-.+)?$|^((row|column)-)?gap$/, SPACE],
  [/^font-size$/, TEXT],
  [/^border-.*radius$/, CORNER],
];
/** Spaces, text sizes and corners in px that aren't a step of the scale. */
function offScale(css: string): number {
  let n = 0;
  for (const [, name, value] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
    const steps = STEPS.find(([names]) => names.test(name!))?.[1];
    if (steps) n += [...value!.matchAll(/([\d.]+)px/g)].filter((m) => !steps.includes(Number(m[1]))).length;
  }
  return n;
}

/** Texts that break the full stop rule: one sentence has none, two or more all have one. */
function wrongStops(source: string): number {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].filter((m) => {
    const raw = (m[1] ?? m[2] ?? m[3])!;
    // Half a text, cut off by a ${…} that holds a text of its own: not judged.
    if (/\$\{[^}]*$|^[^{]*\}/.test(raw)) return false;
    const text = raw.replace(/\$\{[^}]*\}/g, "X").replace(/\b(e\.g|i\.e|approx|no|max|min)\./gi, "");
    const several = /[^.][.!?]["”)]* +["“(]*[A-Z]/.test(text);
    return several ? !/[.!?…:]["”)]*$/.test(text) : /[^.]\.["”)]*$/.test(text) && text.includes(" ");
  }).length;
}

/** Rules that give a page title a size of its own. base.css has the only one: 26 on a phone, 34 on a PC. */
function ownTitleSizes(css: string, titleClasses: string[]): string[] {
  const names = new RegExp(`(^|[\\s>+~])h1(?![\\w-])|\\.(${titleClasses.join("|")})(?![\\w-])`);
  return [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => /(^|[;\s])font(-size)?\s*:/.test(body!))
    .flatMap(([, selector]) => selector!.split(",").map((one) => one.trim()))
    .filter((one) => names.test(one.split(/[\s>+~]+/).at(-1)!));
}

/** One line per file that isn't at its count, saying what to do. */
function problems(found: Counts, counts: Counts, what: string, help: string): string[] {
  return [...new Set([...Object.keys(found), ...Object.keys(counts)])].sort().flatMap((file) => {
    const [now, max] = [found[file] ?? 0, counts[file] ?? 0];
    if (now > max) return [`${file}: ${now} ${what}, ${max} allowed. ${help}`];
    if (now < max)
      return [
        `${file}: ${now} ${what}, better than ${max}. ${now ? `Write ${now}` : "Remove its line"} in one-look.counts.json.`,
      ];
    return [];
  });
}

const files = (ending: string, dir = "") =>
  readdirSync(join(SRC, dir), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(ending))
    .map((f) => relative(SRC, join(f.parentPath, f.name)).replaceAll("\\", "/"));
const count = (names: string[], of: (source: string) => number): Counts =>
  Object.fromEntries(names.map((f) => [f, of(readFileSync(join(SRC, f), "utf8"))] as const).filter(([, n]) => n > 0));

const CHECKS = {
  controls: {
    found: () =>
      count(
        files(".tsx").filter((f) => !PARTS.test(f)),
        rawControls,
      ),
    what: "buttons or fields of its own",
    help: "Use Button, Row, Switch, Segmented, Options, Tiles, SearchField or a field (see Settings › Developer › Style guide). If none fits, change the part for every place.",
  },
  scale: {
    found: () => count(files(".css"), offScale),
    what: "sizes off the scale",
    help: "Use --s2 to --s64 for space, --t12 to --t34 for text, --r8 to --r20 for corners.",
  },
  stops: {
    found: () => count(files(".ts", "strings"), wrongStops),
    what: "texts with a wrong full stop",
    help: "One sentence has no full stop. Two or more all have one.",
  },
} as const;

describe("one look", () => {
  it.each(Object.entries(CHECKS))("%s: no file is over its count, and the counts are up to date", (key, c) => {
    expect(problems(c.found(), allowed[key as keyof typeof CHECKS], c.what, c.help)).toEqual([]);
  });
});

describe("page titles", () => {
  it("have one size, set in base.css", () => {
    const classes = files(".tsx").flatMap((f) =>
      [...readFileSync(join(SRC, f), "utf8").matchAll(/<h1 className="([^"]+)"/g)].flatMap((m) => m[1]!.split(" ")),
    );
    expect(classes).toContain("plant-name");
    const own = files(".css").flatMap((f) =>
      ownTitleSizes(readFileSync(join(SRC, f), "utf8"), classes).map((selector) => `${f}: ${selector}`),
    );
    expect(own).toEqual(["styles/base.css: h1", "styles/base.css: h1"]);
  });
});

describe("the check itself", () => {
  const { what, help } = CHECKS.controls;

  it("stops a new file with a control of its own, and names the parts", () => {
    const [line] = problems({ "pages/New.tsx": rawControls('<button type="button">Go</button>') }, {}, what, help);
    expect(line).toMatch(/^pages\/New\.tsx: 1 .*, 0 allowed\. Use Button, /);
  });

  it("stops a file that goes over its count", () => {
    expect(problems({ "a.tsx": 3 }, { "a.tsx": 2 }, what, help)).toHaveLength(1);
    expect(problems({ "a.tsx": 2 }, { "a.tsx": 2 }, what, help)).toEqual([]);
  });

  it("asks for the lower number once a file got better or is gone", () => {
    expect(problems({ "a.tsx": 1 }, { "a.tsx": 2 }, what, help)[0]).toContain("Write 1 in one-look.counts.json");
    expect(problems({}, { "a.tsx": 2 }, what, help)[0]).toContain("Remove its line");
  });

  it("counts every kind of control, and leaves the parts alone", () => {
    expect(rawControls('<select id="a"><input /><textarea></textarea><button role="switch" /><Button />')).toBe(4);
    expect(["components/parts/Button.tsx", "components/kit.tsx"].every((f) => PARTS.test(f))).toBe(true);
    expect(["components/WishForm.tsx", "pages/kit.tsx"].some((f) => PARTS.test(f))).toBe(false);
  });

  it("counts sizes off the scale, not widths, lines or steps", () => {
    expect(offScale(".a { padding: 10px 16px; font-size: 13px; border-radius: 9px; gap: var(--s8) }")).toBe(3);
    expect(offScale(".a { width: 37px; border: 1px solid; margin: -8px auto 0; border-radius: 50% }")).toBe(0);
    expect(offScale("/* gap: 7px; */ .a { margin: calc(-1 * var(--s8)) }")).toBe(0);
  });

  /** `${` in a made-up source text. */
  const open = "$" + "{";
  it("counts full stops that are missing or too many", () => {
    expect(wrongStops('{ a: "Nothing is due.", b: "Saved. It shows tomorrow" }')).toBe(2);
    expect(wrongStops(`{ a: (n: number) => \`Water ${open}n} plants.\` }`)).toBe(1);
    expect(wrongStops('{ a: "Nothing is due", b: "Saved. It shows tomorrow.", c: "Loading…", d: "2.5 L" }')).toBe(0);
    expect(
      wrongStops(`{ a: (n: number) => \`Off. The ${open}n === 1 ? \`picture ${open}n}\` : "pictures"} stay.\` }`),
    ).toBe(0);
    expect(wrongStops('// It\'s fine.\n{ a: "It\'s dry", b: "Sure? This can\'t be undone." }')).toBe(0);
  });

  it("finds a title with a size of its own, not the text beside it", () => {
    const css = ".head h1 { font-size: 20px } @media (min-width: 900px) { .name, .x { font: 700 1rem a } }";
    expect(ownTitleSizes(css, ["name"])).toEqual([".head h1", ".name"]);
    expect(ownTitleSizes("h1 + p { font-size: 1px } .name { margin: 0 } .name-x { font-size: 1px }", ["name"])).toEqual(
      [],
    );
  });
});
