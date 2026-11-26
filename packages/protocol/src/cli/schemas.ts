import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { jsonSchemas } from "./jsonSchemas.js";

const dir = fileURLToPath(new URL("../../schema/", import.meta.url));
mkdirSync(dir, { recursive: true });
for (const [name, schema] of Object.entries(jsonSchemas()))
  writeFileSync(`${dir}${name}.json`, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`wrote ${Object.keys(jsonSchemas()).length} schemas to ${dir}`);
