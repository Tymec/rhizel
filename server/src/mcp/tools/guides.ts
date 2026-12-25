import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GUIDE_BODY_MAX, GUIDE_TARGETS, GUIDE_TITLE_MAX } from "@rhizel/shared";
import { z } from "zod";
import { invalid } from "../../errors.js";
import { createGuide, getGuide, listGuides, patchGuide } from "../../guides/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const type = z.enum(GUIDE_TARGETS).describe("location is a room; species means every plant of that kind");
const id = z.string().min(1).max(200).describe("Its id from find");
const title = z.string().trim().min(1).max(GUIDE_TITLE_MAX);
const body = z
  .string()
  .max(GUIDE_BODY_MAX)
  .describe(
    "Markdown. A line like 'If leaves turn yellow → ...' shows as an if-then block. A photo is ![caption](photo:<photo id>).",
  );

/** Care guides: advice the grower or the assistant wrote. Deleting one is a confirmed tool (delete_guide). */
export function registerGuideTools(server: McpServer, { db, bus }: McpDeps): void {
  server.registerTool(
    "list_guides",
    {
      title: "List care guides",
      description:
        "Care guides without their text (get_guide has it), newest change first. With for_type and for_id: the guides that reach that thing; for a plant its own first, then its kind, system or vessel, area, room, equipment and a node on its pot; for a room its own first, then its areas'; anything else its own only. q searches titles and text.",
      inputSchema: {
        q: z.string().max(200).optional(),
        for_type: type.optional(),
        for_id: id.optional(),
      },
      annotations: READ,
    },
    (args) =>
      run(async () => {
        if (!args.for_type !== !args.for_id) throw invalid("Give for_type and for_id together");
        return listGuides(db, args);
      }),
  );

  server.registerTool(
    "get_guide",
    {
      title: "Get care guide",
      description: "One care guide with its text and the photos it shows.",
      inputSchema: { guide_id: z.uuid() },
      annotations: READ,
    },
    ({ guide_id }) => run(() => getGuide(db, guide_id)),
  );

  server.registerTool(
    "add_guide",
    {
      title: "Add care guide",
      description:
        "Write a care guide: advice about one thing. It never makes tasks or switches anything (use add_care_rule for a reminder).",
      inputSchema: { title, body: body.optional(), covers_type: type, covers_id: id },
      annotations: WRITE,
    },
    ({ covers_type, covers_id, ...g }) =>
      run(() => createGuide(db, bus, { ...g, covers: { type: covers_type, id: covers_id } })),
  );

  server.registerTool(
    "update_guide",
    {
      title: "Update care guide",
      description:
        "Change a care guide. body replaces the whole text, so get_guide first and keep what should stay, and pass its updated_at as expected_updated_at so a newer change by the grower isn't overwritten. covers_type and covers_id together point it at something else.",
      inputSchema: {
        guide_id: z.uuid(),
        title: title.optional(),
        body: body.optional(),
        covers_type: type.optional(),
        covers_id: id.optional(),
        expected_updated_at: z.iso.datetime({ offset: true }).optional(),
      },
      annotations: WRITE,
    },
    ({ guide_id, covers_type, covers_id, ...patch }) =>
      run(async () => {
        if (!covers_type !== !covers_id) throw invalid("Give covers_type and covers_id together");
        const covers = covers_type && covers_id ? { type: covers_type, id: covers_id } : undefined;
        return patchGuide(db, bus, guide_id, { ...patch, ...(covers && { covers }) });
      }),
  );
}
