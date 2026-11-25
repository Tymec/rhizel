import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { jsonSchemas } from "../src/cli/jsonSchemas.js";

describe("committed JSON Schemas", () => {
  for (const [name, schema] of Object.entries(jsonSchemas()))
    it(`${name}.json is up to date (run pnpm -F @rhizel/protocol schemas)`, () => {
      const file = fileURLToPath(new URL(`../schema/${name}.json`, import.meta.url));
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(schema);
    });
});
