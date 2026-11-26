import { z } from "zod";

export const WISH_FORMS = ["seeds", "plant", "cutting"] as const;
export type WishForm = (typeof WISH_FORMS)[number];

const FORM_WORDS: Record<WishForm, string> = { seeds: "seeds", plant: "a plant", cutting: "a cutting" };

export const WISH_MESSAGES = {
  needsName: "Give the wish a species or a name",
  alreadyGot: "This wish is already got",
  notGot: "This wish isn't got",
  formMismatch: (f: WishForm) => `This wish is for ${FORM_WORDS[f]}`,
  badLink: "Links start with http:// or https://",
  bothSpecies: "Pick a species or write a name, not both",
  formLocked: "A wish you got can't change between seeds, plant and cutting",
  gotNeedsOne: "Give exactly one of packet_id or plant_id",
} as const;

/** One rule per wish field, shared by the REST schemas and the assistant tools. */
export const WISH_FIELDS = {
  species_id: z.string().min(1),
  species_text: z.string().trim().min(1).max(80),
  cultivar: z.string().trim().max(80),
  source: z.string().trim().max(200),
  link: z
    .url({ error: WISH_MESSAGES.badLink })
    .max(500)
    .refine((u) => /^https?:\/\//i.test(u), { message: WISH_MESSAGES.badLink }),
  /** Years 1900–2199: the database has no year 0, and nothing grows outside that anyway. */
  from_month: z.string().regex(/^(19|2[01])\d{2}-(0[1-9]|1[0-2])$/, "Use YYYY-MM"),
  notes: z.string().trim().max(2000),
};

/** The name rules for a whole wish row (also applied by the server to a patched row). */
export function wishNameProblem(w: {
  species_id?: string | null;
  species_text?: string | null;
  cultivar?: string | null;
}): string | null {
  if (!w.species_id && !w.species_text && !w.cultivar) return WISH_MESSAGES.needsName;
  if (w.species_id && w.species_text) return WISH_MESSAGES.bothSpecies;
  return null;
}

export const WishInputSchema = z
  .object({
    species_id: WISH_FIELDS.species_id.optional(),
    species_text: WISH_FIELDS.species_text.optional(),
    cultivar: WISH_FIELDS.cultivar.optional(),
    form: z.enum(WISH_FORMS).default("seeds"),
    source: WISH_FIELDS.source.optional(),
    link: WISH_FIELDS.link.optional(),
    from_month: WISH_FIELDS.from_month.optional(),
    notes: WISH_FIELDS.notes.optional(),
  })
  .superRefine((w, ctx) => {
    const message = wishNameProblem(w);
    if (message) ctx.addIssue({ code: "custom", message, path: ["species_text"] });
  });
export type WishInput = z.infer<typeof WishInputSchema>;

/** Corrections; the server checks the name rules on the merged row. */
export const WishPatchSchema = z.object({
  species_id: WISH_FIELDS.species_id.nullable().optional(),
  species_text: WISH_FIELDS.species_text.nullable().optional(),
  cultivar: WISH_FIELDS.cultivar.nullable().optional(),
  form: z.enum(WISH_FORMS).optional(),
  source: WISH_FIELDS.source.nullable().optional(),
  link: WISH_FIELDS.link.nullable().optional(),
  from_month: WISH_FIELDS.from_month.nullable().optional(),
  notes: WISH_FIELDS.notes.nullable().optional(),
});
export type WishPatch = z.infer<typeof WishPatchSchema>;

/** Mark a wish got: the packet or the plant it became, exactly one. */
export const WishGotSchema = z
  .strictObject({ packet_id: z.uuid().optional(), plant_id: z.uuid().optional() })
  .refine((g) => (g.packet_id === undefined) !== (g.plant_id === undefined), {
    message: WISH_MESSAGES.gotNeedsOne,
  });
export type WishGot = z.infer<typeof WishGotSchema>;

export const WishQuerySchema = z.object({ include_got: z.enum(["true"]).optional() });

export type WishView = {
  id: string;
  species_id: string | null;
  species_text: string | null;
  cultivar: string | null;
  form: WishForm;
  source: string | null;
  link: string | null;
  /** "YYYY-MM" */
  from_month: string | null;
  notes: string | null;
  ready: boolean;
  got_at: string | null;
  got_packet_id: string | null;
  got_plant_id: string | null;
  created_at: string;
};

/** The cultivar, else the species' common name, else the text the grower wrote. */
export function wishName(
  w: { cultivar: string | null; species_id: string | null; species_text: string | null },
  common: (id: string) => string,
): string {
  return w.cultivar || (w.species_id ? common(w.species_id) : null) || w.species_text || "";
}

/** Ready from the first day of its month; `today` is a local YYYY-MM-DD. */
export function wishReady(fromMonth: string | null, today: string): boolean {
  return fromMonth === null || today.slice(0, 7) >= fromMonth;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "From March" within the next 12 months of today, else "From March 2028". */
export function fromLabel(fromMonth: string, today: string): string {
  const [y, m] = fromMonth.split("-").map(Number) as [number, number];
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  const ahead = (y - ty) * 12 + (m - tm);
  const name = MONTHS[m - 1];
  return ahead < 12 ? `From ${name}` : `From ${name} ${y}`;
}
