import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  todayIn,
  WISH_FIELDS,
  WISH_FORMS,
  WishGotSchema,
  WishInputSchema,
  WishPatchSchema,
  type WishView,
  wishName,
} from "@rhizel/shared";
import { z } from "zod";
import type { Executor } from "../../db/client.js";
import { timezoneFor } from "../../settings/service.js";
import { commonNames } from "../../wishes/got.js";
import { createWish, gotWish, listWishes, patchWish, putBack } from "../../wishes/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const fields = {
  species_id: WISH_FIELDS.species_id.describe("A species id from find"),
  species_text: WISH_FIELDS.species_text.describe("When the species isn't in find; a plain name"),
  cultivar: WISH_FIELDS.cultivar,
  form: z.enum(WISH_FORMS).describe("seeds (a packet), plant or cutting"),
  source: WISH_FIELDS.source.describe("Where to get it: a shop, a swap"),
  link: WISH_FIELDS.link.describe("A web link (http or https)"),
  from_month: WISH_FIELDS.from_month.describe("The wish waits until this month (e.g. 2027-03)"),
  notes: WISH_FIELDS.notes,
};

/** For got_wish, add_packet and add_plants: how a wish becomes a packet or plant. */
export const WISH_GOT_HELP =
  "Confirm the wish_id is the wish the grower means (list_wishes shows each wish's name). For a wish with only species_text, find the species or create_species first, then pass that species_id with the wish_id; the wish links to it.";

/** Wishes as the assistant sees them: each with its display name (cultivar, else species, else the written name). */
async function named(db: Executor, list: WishView[]): Promise<(WishView & { name: string })[]> {
  const common = await commonNames(
    db,
    list.map((w) => w.species_id),
  );
  return list.map((w) => ({ name: wishName(w, common), ...w }));
}
const namedOne = async (db: Executor, w: WishView) => (await named(db, [w]))[0]!;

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
    ({ include_got }) =>
      run(async () => named(db, await listWishes(db, { include_got: !!include_got }, await today()))),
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
    (args) => run(async () => namedOne(db, await createWish(db, WishInputSchema.parse(args), await today()))),
  );

  server.registerTool(
    "update_wish",
    {
      title: "Update wish",
      description:
        "Correct a wish. Clear a field with null. Setting only species_id clears species_text, and setting only species_text clears species_id (link a written species later this way). It must still have a species_id, a species_text or a cultivar after the change. The form can't change once the wish is got (put_back_wish first).",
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
    ({ wish_id, ...patch }) =>
      run(async () => namedOne(db, await patchWish(db, wish_id, WishPatchSchema.parse(patch), await today()))),
  );

  server.registerTool(
    "got_wish",
    {
      title: "Got a wish",
      description: `The grower got it: link the packet or plant that's already in the app (exactly one of packet_id, plant_id; a seeds wish takes a packet, others a plant). To add a new packet or plant and mark it in one go, pass wish_id to add_packet or add_plants instead. ${WISH_GOT_HELP}`,
      inputSchema: { wish_id: z.uuid(), packet_id: z.uuid().optional(), plant_id: z.uuid().optional() },
      annotations: WRITE,
    },
    ({ wish_id, ...got }) =>
      run(async () => namedOne(db, await gotWish(db, wish_id, WishGotSchema.parse(got), await today()))),
  );

  server.registerTool(
    "put_back_wish",
    {
      title: "Put wish back",
      description:
        "Undo a got: the wish goes back on the list; the packet or plant stays. A species linked when it was got goes back to what the grower wrote.",
      inputSchema: { wish_id: z.uuid() },
      annotations: WRITE,
    },
    ({ wish_id }) => run(async () => namedOne(db, await putBack(db, wish_id, await today()))),
  );
}
