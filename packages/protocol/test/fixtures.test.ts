import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parsePayload, parseTopic } from "../src/index.js";

const ROOT = fileURLToPath(new URL("../fixtures", import.meta.url));
type Fixture = { topic: string; payload: unknown; error?: string };

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".json") ? [p] : [];
  });
}
const load = (p: string) => JSON.parse(readFileSync(p, "utf8")) as Fixture;
const raw = (f: Fixture) => Buffer.from(typeof f.payload === "string" ? f.payload : JSON.stringify(f.payload));
const name = (p: string) => p.slice(ROOT.length + 1);

describe("valid fixtures", () => {
  const all = files(join(ROOT, "valid"));
  it("cover every topic kind", () => {
    const kinds = new Set(all.map((p) => parseTopic(load(p).topic)).map((t) => (t && "kind" in t ? t.kind : "?")));
    expect([...kinds].sort()).toEqual(
      [
        "cmd",
        "cmd_result",
        "config_desired",
        "config_reported",
        "event",
        "job",
        "meta",
        "safety",
        "set",
        "state",
        "status",
      ].sort(),
    );
  });
  for (const p of all)
    it(name(p), () => {
      const f = load(p);
      const t = parseTopic(f.topic);
      expect(t && "kind" in t).toBe(true);
      if (!t || !("kind" in t)) return;
      const r = parsePayload(t.kind, raw(f));
      expect(r.ok ? "ok" : r.error).toBe("ok");
    });
});

describe("invalid fixtures", () => {
  for (const p of files(join(ROOT, "invalid")))
    it(name(p), () => {
      const f = load(p);
      expect(f.error, "an invalid fixture names the error it expects").toBeTruthy();
      const t = parseTopic(f.topic);
      if (!t || !("kind" in t)) {
        expect(f.error).toBe("topic");
        return;
      }
      const r = parsePayload(t.kind, raw(f));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain(f.error);
    });
});
