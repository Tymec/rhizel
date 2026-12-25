import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CAMERA_SAVE_TARGETS, type CameraSave, GALLERY_KINDS, NodeIdSchema, type PhotoOwnerType } from "@rhizel/shared";
import { z } from "zod";
import { currentActor } from "../../activity/context.js";
import { invalid } from "../../errors.js";
import { listGallery, listOwnPhotos } from "../../photos/gallery.js";
import { ownerExists } from "../../photos/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;

/** Single-quoted for a POSIX shell: a `'` inside becomes `'\''`. */
export const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** curl's `-F file=@"…"` value: inside the double quotes, `\` and `"` are escaped (so `;` and `,` are just text). */
const curlFile = (path: string) => `file=@"${path.replace(/[\\"]/g, "\\$&")}"`;

/** An absolute POSIX path (the command is for sh, bash or zsh); `~` isn't expanded inside quotes. */
const ABSOLUTE = /^\//;

/** Adding and listing photos. Changing and deleting them stays in the app. */
export function registerPhotoTools(server: McpServer, { db, config, photoTickets, cameras, timelapse }: McpDeps): void {
  server.registerTool(
    "add_photo",
    {
      title: "Add photo",
      description:
        "Attach a photo file from the grower's computer to a plant, a seed batch, a system, a vessel, a piece of equipment, a node, a shelf product or a care guide (exactly one id; put a guide's photo into its text as ![caption](photo:<id>)). The file isn't sent through this tool: the answer has a one-time upload link (10 minutes, one photo) and a ready curl command for that path. Run the command in sh, bash or zsh on the computer where the file is (Linux or macOS); it prints the stored photo, and running it again prints the same photo. Only works for an assistant that can run commands there, with curl 7.76 or later. The server keeps the full photo as the app does and stores no location or other metadata. Changing and deleting photos stay in the app.",
      inputSchema: {
        path: z
          .string()
          .min(1)
          .max(4096)
          .describe("Absolute path of the original photo file (JPEG, PNG, WebP, HEIC), as the grower gave it"),
        plant_id: z.uuid().optional(),
        batch_id: z.uuid().optional(),
        system_id: z.uuid().optional(),
        vessel_id: z.uuid().optional(),
        equipment_id: z.uuid().optional(),
        node_id: NodeIdSchema.optional(),
        product_id: z.uuid().optional(),
        guide_id: z.uuid().optional(),
        caption: z.string().trim().max(500).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ path, plant_id, batch_id, system_id, vessel_id, equipment_id, node_id, product_id, guide_id, caption }) =>
      run(async () => {
        const owners = (
          [
            ["plant", plant_id],
            ["batch", batch_id],
            ["system", system_id],
            ["vessel", vessel_id],
            ["equipment", equipment_id],
            ["node", node_id],
            ["product", product_id],
            ["guide", guide_id],
          ] as [PhotoOwnerType, string | undefined][]
        ).filter(([, id]) => id);
        if (owners.length !== 1)
          throw invalid(
            "Give exactly one of plant_id, batch_id, system_id, vessel_id, equipment_id, node_id, product_id or guide_id",
          );
        const [owner_type, owner_id] = owners[0] as [PhotoOwnerType, string];
        if (!ABSOLUTE.test(path))
          throw invalid("Give the file's full path, starting with / (Linux or macOS), not a relative one");
        if (!(await ownerExists(db, owner_type, owner_id))) throw invalid(`No such ${owner_type}`);
        const actor = currentActor();
        if (actor?.type !== "assistant" || !actor.id) throw new Error("add_photo: no assistant key");
        const { token, expiresAt } = photoTickets.issue({
          keyId: actor.id,
          keyName: actor.label,
          owner_type,
          owner_id,
          ...(caption ? { caption } : {}),
          ...(actor.reason ? { reason: actor.reason } : {}),
        });
        const url = `${config.publicBaseUrl.replace(/\/+$/, "")}/mcp/photos/${token}`;
        return {
          upload_url: url,
          command: `curl -sS --fail-with-body -F ${shellQuote(curlFile(path))} ${shellQuote(url)}`,
          expires_at: expiresAt.toISOString(),
          owner: { type: owner_type, id: owner_id },
        };
      }),
  );

  server.registerTool(
    "save_camera_picture",
    {
      title: "Save camera picture",
      description:
        "Take a picture with one of the grower's cameras (equipment of kind camera, ids from list_equipment) and keep it as a photo of one thing the camera looks at (exactly one id): a plant, a system, a vessel, or a seed batch in a vessel it looks at. It's the camera's picture of now, or one a few seconds old. A camera that didn't answer is asked again once a minute at most, and one that refused its login not until the grower fixes it in the app: tell them instead of trying again. It is refused for a camera whose save_pictures is off (list_equipment); only the grower switches that on, in the app. The answer is the stored photo; the image never goes through you.",
      inputSchema: {
        camera_id: z.uuid(),
        plant_id: z.uuid().optional(),
        system_id: z.uuid().optional(),
        vessel_id: z.uuid().optional(),
        batch_id: z.uuid().optional(),
        caption: z.string().trim().max(500).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ camera_id, caption, ...ids }) =>
      run(async () => {
        const targets = CAMERA_SAVE_TARGETS.flatMap((type): CameraSave["target"][] => {
          const id = ids[`${type}_id`];
          return id ? [{ type, id }] : [];
        });
        if (targets.length !== 1) throw invalid("Give exactly one of plant_id, system_id, vessel_id or batch_id");
        const p = await cameras.saveFresh(camera_id, { target: targets[0]!, caption });
        // No URLs: they need the app's login.
        return {
          id: p.id,
          taken_at: p.taken_at,
          caption: p.caption,
          owner: { type: p.owner_type, id: p.owner_id },
        };
      }),
  );

  server.registerTool(
    "list_photos",
    {
      title: "List photos",
      description:
        "Photos newest first, at most one filter: a kind, or one plant, seed batch, system, vessel, node or shelf product (a plant's photos include its notes' and health issues' photos, a batch's its notes'). Node and product photos come only by their id: they aren't in the unfiltered list, as in the app's Gallery. camera_id lists that camera's timelapse instead (the pictures it takes by itself while the light is on, every hour or as the grower set it, if the grower turned that on in the app): the one nearest noon of each day, or with day every picture of that day. Each has its caption, when it was taken, what it belongs to, and moved_from. Page with before = the answer's next. Only lists: adding is add_photo; captions and deleting stay in the app.",
      inputSchema: {
        plant_id: z.uuid().optional(),
        batch_id: z.uuid().optional(),
        system_id: z.uuid().optional(),
        vessel_id: z.uuid().optional(),
        node_id: NodeIdSchema.optional(),
        product_id: z.uuid().optional(),
        camera_id: z.uuid().optional().describe("A camera's timelapse pictures (equipment of kind camera)"),
        day: z.iso.date().optional().describe("With camera_id: every picture of this day (YYYY-MM-DD)"),
        kind: z.enum(GALLERY_KINDS).optional().describe("All photos of one kind of thing"),
        before: z.string().max(200).optional().describe("The previous answer's next, for the following page"),
        limit: z.number().int().min(1).max(100).default(30),
      },
      annotations: READ,
    },
    ({ plant_id, batch_id, system_id, vessel_id, node_id, product_id, camera_id, day, kind, before, limit }) =>
      run(async () => {
        if (day && !camera_id) throw invalid("day needs camera_id");
        if (camera_id) {
          if ([plant_id, batch_id, system_id, vessel_id, node_id, product_id, kind].some(Boolean))
            throw invalid("Pick one filter");
          return timelapse.recent(camera_id, { day, before, limit });
        }
        if (node_id || product_id) {
          if ([plant_id, batch_id, system_id, vessel_id, node_id, product_id, kind].filter(Boolean).length > 1)
            throw invalid("Pick one filter");
          return listOwnPhotos(db, node_id ? { type: "node", id: node_id } : { type: "product", id: product_id! }, {
            before,
            limit,
          });
        }
        const page = await listGallery(db, config, {
          ...(kind ? { kind } : {}),
          ...(plant_id ? { plant: plant_id } : {}),
          ...(batch_id ? { batch: batch_id } : {}),
          ...(system_id ? { system: system_id } : {}),
          ...(vessel_id ? { vessel: vessel_id } : {}),
          ...(before ? { before } : {}),
          limit,
        });
        // No URLs: they need the app's login.
        return {
          photos: page.photos.map((p) => ({
            id: p.id,
            taken_at: p.taken_at,
            caption: p.caption,
            moved_from: p.moved_from,
            owner: p.owner,
          })),
          total: page.total,
          next: page.next,
        };
      }),
  );
}
