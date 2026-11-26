import { z } from "zod";
import { PAYLOAD_SCHEMAS, StatusObjectSchema } from "../payloads.js";

const NAMES: Record<keyof typeof PAYLOAD_SCHEMAS | "status", string> = {
  status: "Status",
  meta: "Meta",
  state: "EntityState",
  set: "EntitySet",
  safety: "Safety",
  event: "Event",
  job: "Job",
  config_desired: "ConfigDesired",
  config_reported: "ConfigReported",
  cmd: "Cmd",
  cmd_result: "CmdResult",
};

/** JSON Schema per payload, for firmware tooling that can't run TypeScript. */
export function jsonSchemas(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [kind, schema] of Object.entries({ ...PAYLOAD_SCHEMAS, status: StatusObjectSchema }))
    out[NAMES[kind as keyof typeof NAMES]] = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  return out;
}
