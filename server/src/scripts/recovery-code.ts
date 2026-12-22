/** Prints a one-time code that sets a new login password. Usage: pnpm -s -F @rhizel/server recovery-code */
import { createRecoveryCode } from "../auth/recovery.js";
import { defaultTimezone } from "../config.js";
import { createDb } from "../db/client.js";
import { timezoneFor } from "../settings/service.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL isn't set. Run this where Rhizel runs, with its settings.");
  process.exit(1);
}
const { db, close } = createDb(url);
try {
  const { code, expiresAt } = await createRecoveryCode(db);
  const timeZone = await timezoneFor(db, { timezone: defaultTimezone() });
  const at = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(expiresAt);
  console.log(`Recovery code:  ${code}
Open Rhizel, choose "Forgot password?" and type it in.
It works once and runs out at ${at} (15 minutes).`);
} catch (err) {
  // Only the database's own words: the query's error also holds its parameters.
  const cause = (err as { cause?: { message?: string; code?: string } }).cause;
  console.error(`Couldn't make a code: ${cause?.message || cause?.code || "the database didn't answer"}`);
  process.exitCode = 1;
} finally {
  await close();
}
