import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { NodeIdSchema, WAKE_MAX_S, WAKE_MIN_S } from "@rhizel/shared";
import { z } from "zod";
import { attachNode, detachNode, requireRuntime, updateNode } from "../../nodes/service.js";
import { getNode, listNodes } from "../../nodes/views.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/**
 * Nodes (M2): reading them, attaching to a system, renaming and the wake interval. Adding a node and making a new
 * password show a secret, removing one revokes its login, and the simulator is for developers: those stay in the app.
 */
export function registerNodeTools(server: McpServer, { db, config, nodes }: McpDeps): void {
  const view = (id: string) => getNode(db, nodes()?.missingLogins ?? new Set(), id, new Date());

  server.registerTool(
    "list_nodes",
    {
      title: "List nodes",
      description:
        "The grower's nodes (ESP32 sensor boards): id, name, role (unit = water chemistry on a reservoir, pot = battery node on a pot), simulated, status (waiting = not attached yet, attached), liveness (online, asleep, late, offline), last seen, next wake, battery % and the system it's on. Node values make sensor alerts (list_alerts) and the same pH, EC and top-up tasks a hand reading does; get_series has their history.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ nodes: await listNodes(db, nodes()?.missingLogins ?? new Set(), new Date()) })),
  );

  server.registerTool(
    "get_node",
    {
      title: "Get node",
      description:
        "One node: liveness, battery (% and volts), firmware, wake interval (report_s, battery nodes; config.pending until the node has applied it), every sensor with its latest value, quality and last 24 h min/avg/max, recent events and bad messages (firmware errors).",
      inputSchema: { node_id: NodeIdSchema },
      annotations: READ,
    },
    ({ node_id }) => run(() => view(node_id)),
  );

  server.registerTool(
    "attach_node",
    {
      title: "Attach node",
      description:
        "Attach a node to a system: its known sensors bind to the system (water sensors to its reservoir). Moving it to another system detaches it from the first. Refused for a unit node on a system without water, for a node with a leak sensor or pump (needs the full setup), and for a simulated node on a system that isn't a test system.",
      inputSchema: { node_id: NodeIdSchema, system_id: z.uuid(), name: z.string().trim().min(1).max(60).optional() },
      annotations: WRITE,
    },
    ({ node_id, system_id, name }) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        const tz = await timezoneFor(db, config);
        await db.transaction((tx) => attachNode(tx, rt, node_id, { system_id, ...(name && { name }) }, tz));
        return view(node_id);
      }),
  );

  server.registerTool(
    "detach_node",
    {
      title: "Detach node",
      description: "Detach a node from its system; it stays added (waiting) and keeps its history.",
      inputSchema: { node_id: NodeIdSchema },
      annotations: WRITE,
    },
    ({ node_id }) =>
      run(async () => {
        requireRuntime(nodes());
        await db.transaction((tx) => detachNode(tx, node_id));
        return view(node_id);
      }),
  );

  server.registerTool(
    "update_node",
    {
      title: "Update node",
      description: `Rename a node, or set a battery node's wake interval (report_s, ${WAKE_MIN_S}–${WAKE_MAX_S} seconds; it applies at the node's next wake). Both are sent to the node.`,
      inputSchema: {
        node_id: NodeIdSchema,
        name: z.string().trim().min(1).max(60).optional(),
        report_s: z.number().int().min(WAKE_MIN_S).max(WAKE_MAX_S).optional(),
      },
      annotations: WRITE,
    },
    ({ node_id, name, report_s }) =>
      run(async () => {
        const rt = requireRuntime(nodes());
        const tz = await timezoneFor(db, config);
        await db.transaction((tx) => updateNode(tx, rt, node_id, { name, report_s }, tz));
        return view(node_id);
      }),
  );
}
