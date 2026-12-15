import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AREA_KINDS, AreaInputSchema, AreaMoveSchema, AreaPatchSchema, aliasesField } from "@rhizel/shared";
import { z } from "zod";
import { createArea, moveToArea, patchArea } from "../../places/areas.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const name = z.string().trim().min(1).max(60);

/** Areas in rooms (a shelf, a windowsill) and moving systems and vessels between them. delete_area is confirmed. */
export function registerAreaTools(server: McpServer, { db }: McpDeps): void {
  server.registerTool(
    "create_area",
    {
      title: "Create area",
      description:
        "A named spot in a room (a shelf, a table, a windowsill, the floor) where systems and vessels stand. Plants follow their system or vessel. Equipment can then light or reach the whole area (add_equipment / update_equipment serves with type area).",
      inputSchema: {
        location_id: z.uuid().describe("A room id"),
        name,
        kind: z.enum(AREA_KINDS).optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) => run(() => createArea(db, AreaInputSchema.parse(args))),
  );

  server.registerTool(
    "update_area",
    {
      title: "Update area",
      description: "Rename an area or change its kind. Moving an area to another room isn't possible.",
      inputSchema: { area_id: z.uuid(), name: name.optional(), kind: z.enum(AREA_KINDS).optional(), ...aliasesField },
      annotations: WRITE,
    },
    ({ area_id, ...patch }) => run(() => patchArea(db, area_id, AreaPatchSchema.parse(patch))),
  );

  server.registerTool(
    "move_to_area",
    {
      title: "Move to area",
      description:
        "Put several systems and vessels in one area of their room (area_id), or take them out of any area (null), all or nothing. Every item must already be in the area's room: moving rooms is update_system / update_vessel. Lights on an area follow what moves in and out.",
      inputSchema: {
        area_id: z.uuid().nullable(),
        items: z
          .array(z.object({ type: z.enum(["system", "vessel"]), id: z.uuid() }))
          .min(1)
          .max(100),
      },
      annotations: WRITE,
    },
    (args) => run(() => moveToArea(db, AreaMoveSchema.parse(args))),
  );
}
