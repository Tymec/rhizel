import { z } from "zod";
import { aliasesField } from "./aliases.js";
import { DateSchema } from "./plants.js";

/** How a seed packet counts its seeds (design: seed stash). */
export const PACKET_COUNT_KINDS = ["exact", "approx", "unknown"] as const;
export type PacketCountKind = (typeof PACKET_COUNT_KINDS)[number];

export const PACKET_MESSAGES = {
  onlyLeft: (n: number) => `Only ${n} left in this packet`,
  usedUp: "This packet is used up",
  hasBatches: "This packet has batches; mark it used up instead",
  speciesLocked: "A packet's species can't change once something is sown from it",
  notMarked: "This packet isn't marked used up",
  noCount: "How many seeds?",
} as const;

const count = z.number().int().min(0).max(100_000);
const fields = {
  cultivar: z.string().trim().max(80),
  source: z.string().trim().max(200),
  notes: z.string().trim().max(2000),
};

/** A count goes with exact and approximate packets, never with unknown ones. */
const countFits = (kind: PacketCountKind, n: number | null | undefined) =>
  kind === "unknown" ? n === undefined || n === null : n !== undefined && n !== null;

export const PacketInputSchema = z
  .object({
    species_id: z.string().min(1),
    cultivar: fields.cultivar.optional(),
    source: fields.source.optional(),
    notes: fields.notes.optional(),
    packed_on: DateSchema.optional(),
    bought_on: DateSchema.optional(),
    count_kind: z.enum(PACKET_COUNT_KINDS),
    count: count.optional(),
    /** The wishlist entry this packet fulfils; it moves to Got. */
    wish_id: z.uuid().optional(),
    ...aliasesField,
  })
  .refine((p) => countFits(p.count_kind, p.count), { message: PACKET_MESSAGES.noCount, path: ["count"] });
export type PacketInput = z.infer<typeof PacketInputSchema>;

/** Corrections; sending count_kind needs a count that fits it (null for unknown). */
export const PacketPatchSchema = z
  .object({
    species_id: z.string().min(1).optional(),
    cultivar: fields.cultivar.nullable().optional(),
    source: fields.source.nullable().optional(),
    notes: fields.notes.nullable().optional(),
    packed_on: DateSchema.nullable().optional(),
    bought_on: DateSchema.nullable().optional(),
    count_kind: z.enum(PACKET_COUNT_KINDS).optional(),
    count: count.nullable().optional(),
    ...aliasesField,
  })
  .refine((p) => p.count_kind === undefined || countFits(p.count_kind, p.count), {
    message: PACKET_MESSAGES.noCount,
    path: ["count"],
  });
export type PacketPatch = z.infer<typeof PacketPatchSchema>;

export const PacketQuerySchema = z.object({ include_used_up: z.enum(["true"]).optional() });

export type PacketHint = "sow_soon" | "old" | null;

export type PacketView = {
  id: string;
  species_id: string;
  cultivar: string | null;
  source: string | null;
  notes: string | null;
  packed_on: string | null;
  bought_on: string | null;
  count_kind: PacketCountKind;
  /** Exact: seeds left. Approximate: what the packet held when added. Unknown: null. */
  count: number | null;
  /** Seeds sown from it: the sum of its batches' sown counts. */
  used: number;
  used_up: boolean;
  used_up_at: string | null;
  germination_rate: number | null;
  batches: number;
  /** Batches with at least one count: the ones the germination rate comes from. */
  counted_batches: number;
  hint: PacketHint;
  keeps_until: string | null;
  photo_thumb: string | null;
  aliases?: string[];
  created_at: string;
};

const pad = (n: number) => String(n).padStart(2, "0");
/** Calendar months added to a YYYY-MM-DD date, the day clamped to the month's last day. */
function addMonthsClamped(d: string, months: number): string {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad(nm)}-${pad(Math.min(day, last))}`;
}

/** Until when a packet's seeds keep, and whether to sow soon (last 6 months) or it's old. Age only, never results. */
export function packetAge(
  p: { packed_on: string | null; bought_on: string | null },
  seedLifeYears: number | null | undefined,
  today: string,
): { hint: PacketHint; keeps_until: string | null } {
  const from = p.packed_on ?? p.bought_on;
  if (!from || !seedLifeYears) return { hint: null, keeps_until: null };
  const until = addMonthsClamped(from, seedLifeYears * 12);
  if (today > until) return { hint: "old", keeps_until: until };
  if (today >= addMonthsClamped(until, -6)) return { hint: "sow_soon", keeps_until: until };
  return { hint: null, keeps_until: until };
}

/** Marked used up, or an exact packet with nothing left. */
export const packetUsedUp = (p: {
  count_kind: PacketCountKind;
  count: number | null;
  used_up_at: string | Date | null;
}): boolean => p.used_up_at !== null || (p.count_kind === "exact" && p.count === 0);
