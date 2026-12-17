import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ElicitResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { localClock } from "@rhizel/shared";
import { z } from "zod";
import { clockNow } from "../../clock.js";
import { assertPassTime, getSystemView, recordLeakTest } from "../../places/service.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { refuse, resolveAt, run } from "./result.js";

const DESCRIPTION = `Record that a system's 48 h leak test (WS-VER-01) passed, which makes it active.
Only the grower can say it passed. If your client supports elicitation, the grower is asked directly and you must NOT pass owner_confirmation.
Otherwise pass owner_confirmation: the grower's own words from this chat, quoted exactly; never write them yourself.
A system that isn't on a rack also needs its own battery water alarm (own_alarm).`;

export const ELICIT_TIMEOUT_MS = 15 * 60_000;

/** The §6.6 gate: a leak test is recorded only on the grower's own confirmation. */
export function registerLeakTestTool(server: McpServer, { db, config }: McpDeps): void {
  server.registerTool(
    "record_leak_test",
    {
      title: "Record leak test",
      description: DESCRIPTION,
      inputSchema: {
        system_id: z.uuid(),
        passed_at: z
          .string()
          .max(40)
          .optional()
          .describe("When the 48 h ended (local YYYY-MM-DDTHH:mm or ISO). Default now."),
        note: z.string().max(2000).optional(),
        own_alarm: z.boolean().optional().describe("Off-rack systems: the grower confirmed their own battery alarm"),
        owner_confirmation: z
          .string()
          .max(1000)
          .optional()
          .describe("Only without elicitation: the grower's quoted words"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args, extra) =>
      run(async () => {
        const sys = await getSystemView(db, args.system_id);
        const offRack = !sys.rack_id;
        const passedAt = await resolveAt(db, config, args.passed_at);
        // Before the form: don't ask the grower to confirm a test that can't be recorded.
        assertPassTime(new Date(sys.created_at), passedAt);
        const tz = await timezoneFor(db, config);
        const ended = localClock(passedAt ? new Date(passedAt) : clockNow(), tz);

        if (server.server.getClientCapabilities()?.elicitation) {
          if (args.owner_confirmation !== undefined)
            return refuse("This client can ask the grower directly; call again without owner_confirmation.");
          const properties: Record<string, { type: "boolean"; title: string; description: string }> = {
            passed: {
              type: "boolean",
              title: "Leak test passed",
              description: `Did the 48 h test on ${sys.name} pass (finished ${ended.date} ${ended.time}): no damp spots on the paper towels and the water level unchanged?`,
            },
          };
          if (offRack)
            properties.own_alarm = {
              type: "boolean",
              title: "Own water alarm",
              description: `${sys.name} isn't on a rack. Does it have its own battery water alarm in place?`,
            };
          const answer = await extra.sendRequest(
            {
              method: "elicitation/create",
              params: {
                message: `Confirm the leak test for ${sys.name}`,
                requestedSchema: { type: "object", properties, required: Object.keys(properties) },
              },
            },
            ElicitResultSchema,
            // The grower may go and look at the towels first; the SDK default (60 s) is too short.
            { timeout: ELICIT_TIMEOUT_MS },
          );
          const content = answer.content as { passed?: boolean; own_alarm?: boolean } | undefined;
          if (answer.action !== "accept" || content?.passed !== true)
            return refuse("Not recorded: the grower didn't confirm the leak test passed.");
          if (offRack && content.own_alarm !== true)
            return refuse("Not recorded: an off-rack system needs its own battery water alarm first.");
          const own = offRack ? true : undefined;
          return recordLeakTest(
            db,
            sys.id,
            { passed_at: passedAt, note: args.note, own_alarm: own },
            {
              confirmation: { method: "elicitation", passed: true, ...(offRack && { own_alarm: true }) },
              confirmed: offRack
                ? "Confirmed in the chat: passed, own alarm in place"
                : "Confirmed in the chat: passed",
            },
          );
        }

        const quote = args.owner_confirmation?.trim();
        if (!quote)
          return refuse(
            "Ask the grower whether the test passed and pass their own words as owner_confirmation. Don't record it without them.",
          );
        if (offRack && args.own_alarm !== true)
          return refuse(
            "This system isn't on a rack: the grower must confirm its own battery water alarm (own_alarm).",
          );
        return recordLeakTest(
          db,
          sys.id,
          { passed_at: passedAt, note: args.note, own_alarm: offRack ? true : args.own_alarm },
          {
            confirmation: { method: "quote", owner_confirmation: quote, ...(offRack && { own_alarm: true }) },
            confirmed: `“${quote}”`,
          },
        );
      }),
  );
}
