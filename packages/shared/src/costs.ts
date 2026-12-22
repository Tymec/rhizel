import { z } from "zod";

export const LINK_TYPES = ["packet", "product", "equipment", "plant"] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export const SHARE_TARGETS = ["plant", "system", "vessel", "room", "batch"] as const;
export type ShareTarget = (typeof SHARE_TARGETS)[number];
export const SPLIT_MODES = ["even", "percent", "amount", "ratio"] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];
/** "Where it went", by kind. */
export const SPEND_KINDS = ["plants_seeds", "shelf", "equipment", "other", "electricity"] as const;
export type SpendKind = (typeof SPEND_KINDS)[number];
/** A plant's cost breakdown. */
export const COST_PARTS = ["electricity", "shelf", "seeds", "bought"] as const;
export type CostPart = (typeof COST_PARTS)[number];
export const RANGE_PRESETS = [
  "this_month",
  "last_month",
  "last_3_months",
  "last_12_months",
  "this_year",
  "all",
  "custom",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export const BADGE_TIERS = ["freeloader", "behind", "almost", "pays", "landlord", "good_looks"] as const;
export type BadgeTier = (typeof BADGE_TIERS)[number];

// ---------- Schemas ----------

const date = z.iso.date({ message: "Use YYYY-MM-DD" });

const lineWhat = z.string().trim().min(1).max(120);
const lineAmount = z.number().int().min(0).max(100_000_000);
const lineQuantity = z.number().int().min(1).max(1000);
const lineLink = z
  .object({ type: z.enum(LINK_TYPES), id: z.uuid() })
  .nullable()
  .optional();
/** `typed`: percent 0-100, an amount in minor units, or a ratio weight (by `mode`; even ignores it). */
const lineSplit = z
  .object({
    mode: z.enum(SPLIT_MODES),
    targets: z
      .array(
        z.object({
          type: z.enum(SHARE_TARGETS),
          id: z.uuid(),
          typed: z
            .number()
            .min(0)
            .max(1e9)
            // Stored as numeric(14,4): more places would round on save and stop adding up.
            .refine((x) => Number(x.toFixed(4)) === x, "Use at most 4 decimal places")
            .optional(),
        }),
      )
      .min(1)
      .max(50),
  })
  .nullable()
  .optional();
const oneOrOther = { message: "A line is either linked or split, not both", path: ["split"] };

export const PurchaseLineInputSchema = z
  .object({
    id: z.uuid().optional(),
    what: lineWhat,
    amount_minor: lineAmount,
    quantity: lineQuantity.default(1),
    link: lineLink,
    split: lineSplit,
  })
  .refine((l) => !(l.link && l.split), oneOrOther);
export type PurchaseLineInput = z.infer<typeof PurchaseLineInputSchema>;

/**
 * A line in a PATCH. A kept line (`id`) keeps every field it leaves out (null clears link or split); a new line
 * needs `what` and `amount_minor`.
 */
export const PurchaseLinePatchSchema = z
  .object({
    id: z.uuid().optional(),
    what: lineWhat.optional(),
    amount_minor: lineAmount.optional(),
    quantity: lineQuantity.optional(),
    link: lineLink,
    split: lineSplit,
  })
  .refine((l) => !(l.link && l.split), oneOrOther)
  .refine((l) => l.id !== undefined || (l.what !== undefined && l.amount_minor !== undefined), {
    message: "A new line needs what and amount_minor",
    path: ["what"],
  });
export type PurchaseLinePatch = z.infer<typeof PurchaseLinePatchSchema>;

export const PurchaseInputSchema = z.object({
  bought_on: date,
  shop: z.string().trim().max(120).optional(),
  note: z.string().trim().max(2000).optional(),
  lines: z.array(PurchaseLineInputSchema).min(1).max(100),
});
export type PurchaseInput = z.infer<typeof PurchaseInputSchema>;
/** `lines` replaces them all (a line that sends its `id` is kept, with the fields it leaves out). */
export const PurchasePatchSchema = z
  .object({
    bought_on: date,
    shop: z.string().trim().max(120),
    note: z.string().trim().max(2000),
    lines: z.array(PurchaseLinePatchSchema).min(1).max(100),
  })
  .partial();
export type PurchasePatch = z.infer<typeof PurchasePatchSchema>;

/** Null removes the price. */
export const PriceInputSchema = z.object({
  amount_minor: z.number().int().min(0).max(100_000_000).nullable(),
  bought_on: date.optional(),
  shop: z.string().trim().max(120).optional(),
});
export type PriceInput = z.infer<typeof PriceInputSchema>;

export const EnergyPriceInputSchema = z.object({
  from_on: date,
  per_kwh: z.number().positive().max(100),
});
export type EnergyPriceInput = z.infer<typeof EnergyPriceInputSchema>;

const unitPrice = z.number().positive().max(100000).nullable().optional();
export const MarketPriceInputSchema = z
  .object({ from_on: date, per_kg: unitPrice, per_piece: unitPrice })
  .refine((p) => p.per_kg != null || p.per_piece != null, {
    message: "Set a price per kg or per piece",
    path: ["per_kg"],
  });
export type MarketPriceInput = z.infer<typeof MarketPriceInputSchema>;

export const CostRangeQuery = z
  .object({
    preset: z.enum(RANGE_PRESETS).optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .refine((q) => q.preset !== "custom" || (q.from !== undefined && q.to !== undefined), {
    message: "A custom range needs from and to",
    path: ["from"],
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "From must not be after to", path: ["from"] });
export type CostRangeQuery = z.infer<typeof CostRangeQuery>;

/** The Costs page's query: a range, and for one room its id (any text, so an unknown one reads as not found). */
export const CostSummaryQuery = CostRangeQuery.safeExtend({ room: z.string().max(100).optional() });
export type CostSummaryQuery = z.infer<typeof CostSummaryQuery>;

export const ScopeQuery = z.object({
  type: z.enum(["plant", "system", "vessel", "room", "batch"]),
  id: z.uuid(),
});
export type ScopeQuery = z.infer<typeof ScopeQuery>;

// ---------- View types ----------

export type LineView = {
  id: string;
  what: string;
  amount_minor: number;
  quantity: number;
  link: { type: LinkType; id: string; name: string } | null;
  split: {
    mode: SplitMode;
    /** `room`: the room the target is in now (null for a room itself, or one with none). */
    targets: {
      type: ShareTarget;
      id: string;
      name: string;
      room: string | null;
      typed: number | null;
      share_minor: number;
    }[];
  } | null;
  kind: SpendKind;
};

export type PurchaseView = {
  id: string;
  bought_on: string;
  shop: string | null;
  note: string | null;
  total_minor: number;
  receipts: { id: string }[];
  lines: LineView[];
};

export type PurchaseListItem = {
  id: string;
  bought_on: string;
  shop: string | null;
  total_minor: number;
  lines: number;
  /** The first lines' names: "Pots, Soil 20 l, Perlite 5 l +3 more". */
  summary: string;
  has_receipt: boolean;
  /** Where its lines went, for the "Monstera A, B, C · Shelf · General" line: split targets and linked plants by name, the rest counted. */
  where: { names: string[]; packets: number; shelf: number; equipment: number; general: number };
  /** On one room's Costs: the part of `total_minor` that is this room's. */
  part_minor?: number;
};

export type CostSummary = {
  from: string | null;
  to: string;
  currency: string;
  /** Set on one room's Costs: every figure is the room's; `all_minor` and `no_room_minor` are the whole home's. */
  place?: { id: string; name: string; all_minor: number; no_room_minor: number };
  spent_minor: number;
  bought_minor: number;
  electricity_minor: number;
  kwh: number;
  kwh_price: number | null;
  grown_minor: number;
  grown: { grams: number; pieces: number };
  by_kind: { kind: SpendKind; minor: number }[];
  by_room: { room_id: string | null; name: string; minor: number }[];
  electricity: {
    equipment_id: string;
    name: string;
    room: string | null;
    watts: number;
    hours_per_day: number;
    kwh: number;
    minor: number;
    /** Days in range counted by its plug (MQ), and the ones of those its plug covered under half of. */
    metered_days: number;
    estimated_days: number;
  }[];
  not_counted: {
    equipment_id: string;
    name: string;
    reason: "watts" | "hours" | "metered";
    room_id: string | null;
  }[];
  purchases: PurchaseListItem[];
};

/**
 * One system's Costs: its cost to run, counted as it is used (the Money card's way), so it is not part of the
 * home's spent total.
 */
export type SystemCosts = {
  from: string | null;
  to: string;
  currency: string;
  place: { id: string; name: string; room_id: string; room: string };
  total_minor: number;
  /** What of `total_minor` went on to plants. */
  passed_on: { minor: number; plants: number };
  /** The system's share. */
  kwh: number;
  kwh_price: number | null;
  /** Harvests of plants while they stood in it. */
  grown_minor: number;
  grown: { grams: number; pieces: number };
  /** Biggest first; they sum to `total_minor`. */
  parts: { part: CostPart; minor: number }[];
  /** The system's share of each equipment that serves it; `also`: what else that equipment serves. */
  electricity: { equipment_id: string; name: string; kind: string; minor: number; kwh: number; also: string[] }[];
  /** Products used on it (`uses`) and purchase lines bought for it (`bought_on`). */
  used: { key: string; name: string; uses: number | null; bought_on: string | null; minor: number }[];
  not_counted: CostSummary["not_counted"];
};

/**
 * Where a part's money came from, for the app to word: the top names (equipment, products, purchase lines; `more`
 * beyond those), the system or vessel it came through when it all came through one (plant cards only), and for
 * seeds the batches (`plants`: how many plants that batch made).
 */
export type PartDetail = {
  names: string[];
  more: number;
  via: { type: "system" | "vessel"; name: string } | null;
  batches: { sown_on: string; plants: number }[];
};
export type ScopePart = { part: CostPart; minor: number; detail: PartDetail };

export type ScopeMoney = {
  month_minor: number;
  lifetime_minor: number;
  /** Plants only. */
  gave_back_minor: number;
  /** Systems and vessels: what passed on to plants (and, from a vessel, to batches still growing). */
  passed_on: { month_minor: number; lifetime_minor: number; plants: number; batches: number } | null;
  /** All time, biggest first; they sum to `lifetime_minor`. */
  parts: ScopePart[];
  /** This month, biggest first; they sum to `month_minor`. */
  month_parts: ScopePart[];
  since: string | null;
  badge: { tier: BadgeTier; pct: number; line: string } | null;
  /** This month's electricity per equipment that reached this scope, biggest first. */
  equipment: { equipment_id: string; minor: number }[];
};

// ---------- Helpers ----------

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** First day of the month `back` months before the month of `today` (year-safe). */
function monthStart(today: string, back: number): { y: number; m: number } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1 - back;
  return { y: y + Math.floor(m / 12), m: (((m % 12) + 12) % 12) + 1 };
}

export class CustomRangeError extends Error {
  readonly code = "custom_range";
  constructor() {
    super("A custom range needs from and to");
    this.name = "CustomRangeError";
  }
}

/** The date range a preset stands for, ending on `today` (custom takes its own). */
export function rangeFor(
  preset: RangePreset,
  today: string,
  custom?: { from: string; to: string },
): { from: string | null; to: string } {
  switch (preset) {
    case "this_month": {
      const s = monthStart(today, 0);
      return { from: ymd(s.y, s.m, 1), to: today };
    }
    case "last_month": {
      const s = monthStart(today, 1);
      return { from: ymd(s.y, s.m, 1), to: ymd(s.y, s.m, new Date(Date.UTC(s.y, s.m, 0)).getUTCDate()) };
    }
    case "last_3_months": {
      const s = monthStart(today, 2);
      return { from: ymd(s.y, s.m, 1), to: today };
    }
    case "last_12_months": {
      const s = monthStart(today, 11);
      return { from: ymd(s.y, s.m, 1), to: today };
    }
    case "this_year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all":
      return { from: null, to: today };
    case "custom":
      if (!custom) throw new CustomRangeError();
      return { from: custom.from, to: custom.to };
  }
}

export class SplitError extends Error {
  constructor(public readonly kind: "amounts" | "percent" | "ratio") {
    super(
      kind === "amounts"
        ? "The amounts must add up to the line total"
        : kind === "percent"
          ? "The percentages must add up to 100"
          : "The ratio needs at least one share above zero",
    );
    this.name = "SplitError";
  }
}

/** Split a total over targets; the shares always sum to `totalMinor` (largest remainder, ties by index). */
export function splitShares(totalMinor: number, mode: SplitMode, typed: number[]): number[] {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) throw new SplitError("amounts");
  const bad = mode === "amount" ? "amounts" : mode === "percent" ? "percent" : "ratio";
  if (mode !== "even" && typed.some((w) => !Number.isFinite(w) || w < 0)) throw new SplitError(bad);
  if (mode === "amount") {
    if (typed.some((w) => !Number.isInteger(w)) || typed.reduce((a, b) => a + b, 0) !== totalMinor) {
      throw new SplitError("amounts");
    }
    return [...typed];
  }
  if (mode === "percent" && Math.abs(typed.reduce((a, b) => a + b, 0) - 100) > 1e-9) throw new SplitError("percent");
  const weights = mode === "even" ? typed.map(() => 1) : typed;
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) throw new SplitError("ratio");
  const exact = weights.map((w) => (totalMinor * w) / sum);
  const out = exact.map((x) => Math.min(totalMinor, Math.max(0, Math.floor(x))));
  const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  // Largest remainder; the loops also repair any float drift so the sum is always exact.
  let left = totalMinor - out.reduce((a, b) => a + b, 0);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) {
    const i = order[k]?.i ?? 0;
    out[i] = (out[i] ?? 0) + 1;
  }
  for (let k = order.length - 1; left < 0; k = (k - 1 + order.length) % order.length) {
    const i = order[k]?.i ?? 0;
    if ((out[i] ?? 0) > 0) {
      out[i] = (out[i] ?? 0) - 1;
      left++;
    }
  }
  return out;
}

/** The joke tier for a plant; null when it has cost nothing. */
export function badgeTier(costMinor: number, gaveBackMinor: number, canHarvest: boolean): BadgeTier | null {
  if (costMinor <= 0) return null;
  if (!canHarvest && gaveBackMinor <= 0) return "good_looks";
  const ratio = gaveBackMinor / costMinor;
  if (ratio <= 0) return "freeloader";
  if (ratio < 0.5) return "behind";
  if (ratio < 1) return "almost";
  if (ratio < 3) return "pays";
  return "landlord";
}

/** Settles float noise (0.29 * 100 = 28.999...) before flooring. */
const floorTidy = (n: number) => Math.floor(Number(n.toFixed(6)));

/** The badge's paid-back percent: 0 when nothing came back, else at least 1 (so it never reads "0 %" on a tier above). */
export function badgePct(tier: BadgeTier, ratio: number): number {
  if (tier === "freeloader" || tier === "good_looks") return 0;
  return Math.max(1, floorTidy(ratio * 100));
}

/** "{times}×", floored to one decimal so it never rounds up past a tier's bound (2.96 → 2.9). */
export const badgeTimes = (ratio: number): number => floorTidy(ratio * 10) / 10;

const HARVEST_ICONS = ["pepper", "tomato", "berry", "herb", "leafy"];

/** Whether a species gives something to harvest: it fruits, or its icon is a crop. */
export function speciesHarvestable(s: { stages: readonly string[]; icon?: string }): boolean {
  return s.stages.includes("fruiting") || HARVEST_ICONS.includes(s.icon ?? "");
}

const EURO_AREA = [
  "AT",
  "BE",
  "HR",
  "CY",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PT",
  "SK",
  "SI",
  "ES",
  "BG",
];
const REGION_CURRENCY: Record<string, string> = {
  PL: "PLN",
  GB: "GBP",
  US: "USD",
  CZ: "CZK",
  SE: "SEK",
  NO: "NOK",
  DK: "DKK",
  CH: "CHF",
  UA: "UAH",
  CA: "CAD",
  AU: "AUD",
  JP: "JPY",
};

/**
 * Minor units ("186,40 zł" is 18640) → text. Amounts are always kept in hundredths, so a currency written with no
 * decimals (JPY) shows hundredths when it has them ("¥10.5") instead of rounding them away.
 */
export function formatMinor(minor: number, currency: string, locale: string | undefined): string {
  const fmt = new Intl.NumberFormat(locale, { style: "currency", currency });
  if ((fmt.resolvedOptions().maximumFractionDigits ?? 2) >= 2) return fmt.format(minor / 100);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** Every currency `currencyForLocale` can give (each must be on CURRENCIES, or the web's auto-fill is refused). */
export const LOCALE_CURRENCIES: readonly string[] = ["EUR", ...new Set(Object.values(REGION_CURRENCY))];

/** A sensible default currency for a browser locale; EUR when unsure. */
export function currencyForLocale(locale: string): string {
  let region: string | undefined;
  try {
    const l = new Intl.Locale(locale.replace(/_/g, "-"));
    region = l.region ?? l.maximize().region;
  } catch {
    region = undefined;
  }
  if (!region) return "EUR";
  if (EURO_AREA.includes(region)) return "EUR";
  return REGION_CURRENCY[region] ?? "EUR";
}

/** Where a purchase line counts in "Where it went". */
export function lineKind(link: LinkType | null): Exclude<SpendKind, "electricity"> {
  switch (link) {
    case "packet":
    case "plant":
      return "plants_seeds";
    case "product":
      return "shelf";
    case "equipment":
      return "equipment";
    default:
      return "other";
  }
}

/** Joking lines per tier. Placeholders: {name} {owed} {times} {cost}. Kind, never mean. */
export const BADGE_LINES: Record<BadgeTier, readonly string[]> = {
  freeloader: [
    "{name} lives here rent-free. So far.",
    "{name} hasn't paid you back yet. Early days.",
    "{name} is still on the house.",
  ],
  behind: [
    "{name} owes you {owed}. It's working on it.",
    "{name} is {owed} behind. Give it time.",
    "{name} has started paying you back. {owed} to go.",
  ],
  almost: [
    "{name} is nearly square.",
    "{name} is almost even. One more good harvest.",
    "{name} can see the finish line.",
  ],
  pays: [
    "{name} has given back {times}× what it cost.",
    "{name} is in the black: {times}× its cost.",
    "{name} is paying its way, {times}× over.",
  ],
  landlord: [
    "{name} paid for itself {times}×. Raise its rent?",
    "{name} has earned {times}× its keep. Quite the landlord.",
    "{name} is {times}× ahead. Treat it to something nice.",
  ],
  good_looks: [
    "{name}: {cost}, and worth every penny.",
    "{name} pays in good looks. {cost} well spent.",
    "{name} costs {cost} and asks only to be admired.",
  ],
};

/** A stable pick for a plant: the same plant always gets the same line. */
export function badgeLine(tier: BadgeTier, plantId: string, vars: Record<string, string>): string {
  let h = 0;
  for (let i = 0; i < plantId.length; i++) h = (h * 31 + plantId.charCodeAt(i)) >>> 0;
  const lines = BADGE_LINES[tier];
  const line = lines[h % lines.length] ?? "";
  return line.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}
