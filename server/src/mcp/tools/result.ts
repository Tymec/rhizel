import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { parseLocalTime } from "@rhizel/shared";
import { ZodError } from "zod";
import type { Config } from "../../config.js";
import type { Executor } from "../../db/client.js";
import { GONE_MESSAGE, HttpError, isForeignKeyViolation } from "../../errors.js";
import { timezoneFor } from "../../settings/service.js";

/** A tool's answer: the data as JSON text (what every client can read). */
const ok = (data: unknown): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
});
/** A refusal the assistant can read and pass on (the app's own message). */
export const refuse = (message: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text: message }],
});

/** Runs a tool body; the app's errors come back as readable refusals, not protocol errors. */
export async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const out = await fn();
    return out && typeof out === "object" && "content" in out ? (out as CallToolResult) : ok(out);
  } catch (err) {
    if (err instanceof HttpError) return refuse(err.message);
    if (isForeignKeyViolation(err)) return refuse(GONE_MESSAGE);
    if (err instanceof ZodError)
      return refuse(
        err.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; "),
      );
    throw err;
  }
}

/**
 * An optional `at` from the assistant as an ISO instant: either with an offset, or the grower's wall clock
 * ("2026-07-10T09:00") in the Settings timezone.
 */
export async function resolveAt(db: Executor, config: Config, at: string | undefined): Promise<string | undefined> {
  if (at === undefined) return undefined;
  const d = parseLocalTime(at, await timezoneFor(db, config));
  if (!d) throw new HttpError(400, "invalid_input", `“${at}” isn't a time. Use YYYY-MM-DDTHH:mm (local) or ISO 8601.`);
  return d.toISOString();
}
