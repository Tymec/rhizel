import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { aliasesField, PACKET_COUNT_KINDS, PacketInputSchema, PacketPatchSchema, todayIn } from "@rhizel/shared";
import { and, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { undoableChanges } from "../../activity/undo.js";
import { photo } from "../../db/schema.js";
import { batchHeat } from "../../gear/heatRecord.js";
import { listBatchNotes } from "../../plants/logs.js";
import { getBatchView } from "../../propagation/batches.js";
import {
  createPacket,
  getPacketView,
  listPackets,
  patchPacket,
  restorePacket,
  useUpPacket,
} from "../../propagation/packets.js";
import { timezoneFor } from "../../settings/service.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";
import { WISH_GOT_HELP } from "./wishes.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const COUNT_HELP =
  "count_kind: exact (count = seeds in it now; sowing counts it down), approx (count = about how many it held; only a note, never changes) or unknown (no count).";
const fields = {
  cultivar: z.string().trim().max(80),
  source: z.string().trim().max(200).describe("Where it came from: a shop, a swap, free with an order"),
  notes: z.string().trim().max(2000),
  packed_on: z.iso.date().describe("Packed date on the packet (YYYY-MM-DD)"),
  bought_on: z.iso.date().describe("When the grower got it (YYYY-MM-DD)"),
  count: z.number().int().min(0).max(100_000),
};

/** The grower's seed packets (design: seed stash). Deleting one is a confirmed tool (delete_packet). */
export function registerPacketTools(server: McpServer, { db, config }: McpDeps): void {
  const today = async () => todayIn(await timezoneFor(db, config));

  server.registerTool(
    "list_packets",
    {
      title: "List seed packets",
      description:
        "The grower's seed packets: species, cultivar, seeds left (count, count_kind) and used, germination rate, and hint (sow_soon in the last 6 months of the species' seed life, old after it). Packets that need sowing come first. Used-up packets only with include_used_up.",
      inputSchema: { include_used_up: z.boolean().optional() },
      annotations: READ,
    },
    ({ include_used_up }) => run(async () => listPackets(db, { include_used_up: !!include_used_up }, await today())),
  );

  server.registerTool(
    "get_packet",
    {
      title: "Get seed packet",
      description: "One seed packet with the batches sown from it (batch_list) and its germination rate.",
      inputSchema: { packet_id: z.uuid() },
      annotations: READ,
    },
    ({ packet_id }) =>
      run(async () => {
        const tz = await timezoneFor(db, config);
        return getPacketView(db, packet_id, todayIn(tz), tz);
      }),
  );

  server.registerTool(
    "get_batch",
    {
      title: "Get seed batch",
      description:
        "One seed batch: species, cultivar, vessel, sown date and count, its counts over time, graduated, remaining, germination rate, gear (the lights, heaters, air pumps, pumps and fans reaching it through its vessel; whole_room marks the room's own, off means its plug says so) and heated, and its photos (newest 20 with captions; moved_from names the plant a photo came back from). list_photos with batch_id has the rest. notes are what was written about the batch (add_journal with batch_id), newest first, at most 50; notes_total counts them all. heat is its heat record: class on_heat (a heater was under its tray for more than half of the days up to the first sprout), part, no_heat, or not_known (sown before heat was recorded; never read it as no heat); spans, newest first; whole_room names heaters that warmed the whole room, which never count as on heat. undoable lists its counts and graduations the undo tool may still take back, with their entry_id.",
      inputSchema: { batch_id: z.uuid() },
      annotations: READ,
    },
    ({ batch_id }) =>
      run(async () => {
        const tz = await timezoneFor(db, config);
        const batch = await getBatchView(db, batch_id, tz);
        const here = and(eq(photo.ownerType, "batch"), eq(photo.ownerId, batch_id));
        const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(photo).where(here);
        const newest = await db
          .select()
          .from(photo)
          .where(here)
          .orderBy(desc(photo.takenAt), desc(photo.createdAt))
          .limit(20);
        const allNotes = await listBatchNotes(db, batch_id);
        const notes = allNotes.slice(0, 50).map((e) => ({
          id: e.id.slice("journal:".length),
          time: e.time,
          text: e.data.text,
        }));
        return {
          batch,
          notes,
          notes_total: allNotes.length,
          photos: {
            total: n,
            newest: newest.map((p) => ({
              id: p.id,
              taken_at: p.takenAt.toISOString(),
              caption: p.caption,
              moved_from: p.movedFrom,
            })),
          },
          heat: (await batchHeat(db, batch_id, tz)).heat,
          undoable: await undoableChanges(db, { type: "batch", id: batch_id }),
        };
      }),
  );

  server.registerTool(
    "add_packet",
    {
      title: "Add seed packet",
      description: `A seed packet the grower has (species from find). New seed batches are sown from a packet (sow_batch). ${COUNT_HELP}`,
      inputSchema: {
        species_id: z.string().min(1),
        cultivar: fields.cultivar.optional(),
        source: fields.source.optional(),
        notes: fields.notes.optional(),
        packed_on: fields.packed_on.optional(),
        bought_on: fields.bought_on.optional(),
        count_kind: z.enum(PACKET_COUNT_KINDS),
        count: fields.count.optional(),
        wish_id: z.uuid().optional().describe(`The wishlist seeds wish this packet is: marks it got. ${WISH_GOT_HELP}`),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    (args) => run(async () => createPacket(db, PacketInputSchema.parse(args), await today())),
  );

  server.registerTool(
    "update_packet",
    {
      title: "Update seed packet",
      description: `Correct a seed packet or recount it (count). Clear a field with null. The species can't change once something was sown from it. ${COUNT_HELP}`,
      inputSchema: {
        packet_id: z.uuid(),
        species_id: z.string().min(1).optional(),
        cultivar: fields.cultivar.nullable().optional(),
        source: fields.source.nullable().optional(),
        notes: fields.notes.nullable().optional(),
        packed_on: fields.packed_on.nullable().optional(),
        bought_on: fields.bought_on.nullable().optional(),
        count_kind: z.enum(PACKET_COUNT_KINDS).optional(),
        count: fields.count.nullable().optional(),
        ...aliasesField,
      },
      annotations: WRITE,
    },
    ({ packet_id, ...patch }) =>
      run(async () => patchPacket(db, packet_id, PacketPatchSchema.parse(patch), await today())),
  );

  server.registerTool(
    "use_up_packet",
    {
      title: "Mark packet used up",
      description:
        "The packet is finished (or lost, or the rest is bad), even with seeds left. It keeps its history; restore_packet undoes it.",
      inputSchema: { packet_id: z.uuid() },
      annotations: WRITE,
    },
    ({ packet_id }) => run(async () => useUpPacket(db, packet_id, await today())),
  );

  server.registerTool(
    "restore_packet",
    {
      title: "Put packet back in use",
      description:
        "Undo use_up_packet. An exact packet with 0 left stays used up until it's recounted with update_packet.",
      inputSchema: { packet_id: z.uuid() },
      annotations: WRITE,
    },
    ({ packet_id }) => run(async () => restorePacket(db, packet_id, await today())),
  );
}
