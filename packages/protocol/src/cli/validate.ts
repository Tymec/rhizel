import { validatePath } from "./check.js";

const paths = process.argv.slice(2);
if (!paths.length) {
  console.error("usage: pnpm -F @rhizel/protocol validate <file|folder>…");
  process.exit(2);
}
const problems = paths.flatMap(validatePath);
for (const p of problems) console.error(p);
console.log(problems.length ? `${problems.length} problem(s)` : "all messages valid");
process.exit(problems.length ? 1 : 0);
