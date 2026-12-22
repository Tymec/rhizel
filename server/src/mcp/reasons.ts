import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ACTIVITY_REASON_MAX } from "@rhizel/shared";
import { z } from "zod";
import { currentActor, withActor } from "../activity/context.js";

const Reason = z
  .string()
  .trim()
  .max(ACTIVITY_REASON_MAX)
  .optional()
  .describe("Why, in one short sentence; shown to the grower.");

type Handler = (...args: unknown[]) => unknown;
type Register = (
  name: string,
  config: { inputSchema?: Record<string, z.ZodType>; annotations?: { readOnlyHint?: boolean } },
  handler: Handler,
) => unknown;

/** Not in Activity, so there is nowhere to show a reason. */
const NO_REASON = new Set(["mark_feedback_fixed"]);

/**
 * Gives every tool registered afterwards, unless it only reads or is in NO_REASON, an optional `reason`: the call runs with it on the
 * actor, so record() keeps it on each entry the call makes. A tool with its own `reason` (end_plant) still gets it,
 * so one text serves both; the others never see it. The text is only ever shown: nothing decides on it.
 * Each call also gets a group id of its own, so what one call did can be undone together.
 */
export function addReasons(server: McpServer): void {
  const register = server.registerTool.bind(server) as unknown as Register;
  const withReason: Register = (name, config, handler) => {
    if (config.annotations?.readOnlyHint || NO_REASON.has(name)) return register(name, config, handler);
    const shape = config.inputSchema;
    const own = !!shape && "reason" in shape;
    return register(name, { ...config, inputSchema: { ...shape, reason: Reason } }, (args, extra) => {
      const { reason, ...rest } = args as { reason?: string };
      // Without a schema of its own the SDK calls a handler with `extra` only.
      const call = async () => (shape ? handler(own ? args : rest, extra) : handler(extra));
      const actor = currentActor();
      if (!actor) return call();
      return withActor({ ...actor, ...(reason && { reason }), groupId: actor.groupId ?? randomUUID() }, call);
    });
  };
  server.registerTool = withReason as unknown as McpServer["registerTool"];
}
