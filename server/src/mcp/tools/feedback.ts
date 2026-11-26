import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { FEEDBACK_LIMITS, FEEDBACK_STATUSES } from "@rhizel/shared";
import { z } from "zod";
import { scaledForAssistant } from "../../feedback/image.js";
import { feedbackFile, getFeedback, listFeedback, patchFeedback } from "../../feedback/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const text = (data: unknown) => ({ type: "text" as const, text: JSON.stringify(data, null, 2) });

/** The developer's notes on the app itself (developer mode). Not part of Activity. */
export function registerFeedbackTools(server: McpServer, { db, config }: McpDeps): void {
  server.registerTool(
    "list_feedback",
    {
      title: "List feedback",
      description:
        "The developer's notes on the app itself: id, category, note, status, route and when. Open items by default; status fixed lists the ones already done.",
      inputSchema: { status: z.enum(FEEDBACK_STATUSES).optional().describe("open (default) or fixed") },
      annotations: READ,
    },
    ({ status }) =>
      run(async () =>
        (await listFeedback(db, { status: status ?? "open" })).map((f) => ({
          id: f.id,
          category: f.category,
          note: f.note,
          status: f.status,
          route: f.context.route,
          created_at: f.created_at,
        })),
      ),
  );

  server.registerTool(
    "get_feedback",
    {
      title: "Get feedback",
      description:
        "One feedback item in full (note, context with route, viewport, theme and console) with its screenshot as an image.",
      inputSchema: { feedback_id: z.uuid().describe("The feedback's id, from list_feedback") },
      annotations: READ,
    },
    ({ feedback_id }) =>
      run(async () => {
        const fb = await getFeedback(db, feedback_id);
        const rel = await feedbackFile(db, feedback_id, "full");
        if (!rel) return { content: [text(fb)] };
        let png: Buffer;
        try {
          png = await readFile(join(config.photoDir, rel));
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT")
            return { content: [text({ ...fb, image_missing: true })] };
          throw err;
        }
        const scaled = await scaledForAssistant(png);
        return {
          content: [text(fb), { type: "image" as const, data: scaled.toString("base64"), mimeType: "image/png" }],
        };
      }),
  );

  server.registerTool(
    "mark_feedback_fixed",
    {
      title: "Mark feedback fixed",
      description: "Marks a feedback item fixed, with a short note on what was done (shown to the developer).",
      inputSchema: {
        feedback_id: z.uuid().describe("The feedback's id, from list_feedback"),
        fixed_note: z.string().trim().min(1).max(FEEDBACK_LIMITS.fixedNote),
      },
      annotations: WRITE,
    },
    ({ feedback_id, fixed_note }) => run(() => patchFeedback(db, feedback_id, { status: "fixed", fixed_note })),
  );
}
