import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { todayIn, WISH_FORMS, WishGotSchema, WishInputSchema, WishPatchSchema } from "@rhizel/shared";
import { z } from "zod";
import { timezoneFor } from "../../settings/service.js";
import { createWish, gotWish, listWishes, patchWish, putBack } from "../../wishes/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const fields = {
  species_id: z.string().min(1).describe("A species id from find"),
  species_text: z.string().trim().min(1).max(80).describe("When the species isn't in find; a plain name"),
  cultivar: z.string().trim().max(80),
  form: z.enum(WISH_FORMS).describe("seeds (a packet), plant or cutting"),
  source: z.string().trim().max(200).describe("Where to get it: a shop, a swap"),
  link: z.string().max(500).describe("A web link (http or https)"),
  from_month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM")
    .describe("YYYY-MM: not before this month"),
  notes: z.string().trim().max(2000),
};

/** The grower's wishlist: plants and seeds they want. Removing one is a confirmed tool (remove_wish). */
export function registerWishTools(server: McpServer, { db, config }: McpDeps): void {
  const today = async () => todayIn(await timezoneFor(db, config));

  server.registerTool(
    "list_wishes",
    {
      title: "List wishes",
      description:
        "The grower's wishlist. Ready wishes (no from_month, or it has come) first, then waiting ones by month. Wishes they already got only with include_got.",
      inputSchema: { include_got: z.boolean().optional() },
      annotations: READ,
    },
    ({ include_got }) => run(async () => listWishes(db, { include_got: !!include_got }, await today())),
  );

  server.registerTool(
    "add_wish",
    {
      title: "Add wish",
      description:
        "Put a plant or seeds on the wishlist. Give a species (species_id from find), or species_text for a name find doesn't know, or just a cultivar; not both species_id and species_text.",
      inputSchema: {
        species_id: fields.species_id.optional(),
        species_text: fields.species_text.optional(),
        cultivar: fields.cultivar.optional(),
        form: fields.form.optional(),
        source: fields.source.optional(),
        link: fields.link.optional(),
        from_month: fields.from_month.optional(),
        notes: fields.notes.optional(),
      },
      annotations: WRITE,
    },
    (args) => run(async () => createWish(db, WishInputSchema.parse(args), await today())),
  );

  server.registerTool(
    "update_wish",
    {
      title: "Update wish",
      description:
        "Correct a wish. Clear a field with null. It must still have a species_id, a species_text or a cultivar after the change. The form can't change once the wish is got (put_back_wish first).",
      inputSchema: {
        wish_id: z.uuid(),
        species_id: fields.species_id.nullable().optional(),
        species_text: fields.species_text.nullable().optional(),
        cultivar: fields.cultivar.nullable().optional(),
        form: fields.form.optional(),
        source: fields.source.nullable().optional(),
        link: fields.link.nullable().optional(),
        from_month: fields.from_month.nullable().optional(),
        notes: fields.notes.nullable().optional(),
      },
      annotations: WRITE,
    },
    ({ wish_id, ...patch }) => run(async () => patchWish(db, wish_id, WishPatchSchema.parse(patch), await today())),
  );

  server.registerTool(
    "got_wish",
    {
      title: "Got a wish",
      description:
        "The grower got it: link the packet or plant that's already in the app (exactly one of packet_id, plant_id; a seeds wish takes a packet, others a plant). To add a new packet or plant and mark it in one go, pass wish_id to add_packet or add_plants instead.",
      inputSchema: { wish_id: z.uuid(), packet_id: z.uuid().optional(), plant_id: z.uuid().optional() },
      annotations: WRITE,
    },
    ({ wish_id, ...got }) => run(async () => gotWish(db, wish_id, WishGotSchema.parse(got), await today())),
  );

  server.registerTool(
    "put_back_wish",
    {
      title: "Put wish back",
      description: "Undo a got: the wish goes back on the list; the packet or plant stays.",
      inputSchema: { wish_id: z.uuid() },
      annotations: WRITE,
    },
    ({ wish_id }) => run(async () => putBack(db, wish_id, await today())),
  );
}
