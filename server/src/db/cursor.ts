import { HttpError } from "../errors.js";
import { isUuid } from "./client.js";

/** A timestamptz as Postgres prints it: "2026-11-20 10:00:00.123456+00". */
const PG_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;

/** The cursor keeps Postgres' microseconds: a JS Date would round them and skip or repeat rows. */
export const encodeCursor = (time: string, id: string) => Buffer.from(JSON.stringify([time, id])).toString("base64url");

export function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString());
    const ok =
      Array.isArray(v) && typeof v[0] === "string" && PG_TIME.test(v[0]) && typeof v[1] === "string" && isUuid(v[1]);
    if (ok) return [v[0], v[1]];
  } catch {}
  throw new HttpError(400, "invalid_input", "Bad page cursor");
}
