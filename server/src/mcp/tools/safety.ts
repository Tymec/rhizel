import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { NodeIdSchema } from "@rhizel/shared";
import { z } from "zod";
import { clockNow } from "../../clock.js";
import { getSafetyOverview, listSafetyTests } from "../../safety/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;

/**
 * Water safety (M5c): read-only tools.
 * All safety-mutating commands (safety_ack, safety_silence, maintenance, test_mode, record_safety_test)
 * stay app-only per design decision.
 */
export function registerSafetyTools(server: McpServer, { db, config }: McpDeps): void {
  server.registerTool(
    "get_safety_status",
    {
      title: "Get water safety status",
      description:
        "Rack-wide water safety overview: Urgent push channel readiness (WS-ALR-05), rack safety states (ARMED/TRIPPED/SAFE_HOLD/MAINT/TEST/BUS_LOST), wired bus status and any bus disagreement (WS-BUS-03), active maintenance timers, probes due for monthly testing (>35 days, WS-VER-02), commissioning checklist gaps (WS-VER-01/01b), and recent safety events (summary.in_use / water_nodes: whether Safety has anything to watch). Read-only — ack, silence, maintenance and monthly test controls stay in the app.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(() => getSafetyOverview(db, config, clockNow())),
  );

  server.registerTool(
    "list_safety_tests",
    {
      title: "List monthly safety probe tests",
      description:
        "History of recorded monthly leak-probe verification tests (WS-VER-02), newest first. Filter optionally by node_id, entity_id, or limit.",
      inputSchema: {
        node_id: NodeIdSchema.optional(),
        entity_id: z.string().min(1).max(32).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: READ,
    },
    ({ node_id, entity_id, limit }) =>
      run(async () => ({
        tests: await listSafetyTests(db, { node_id, entity_id, limit: limit ?? 50 }),
      })),
  );
}
