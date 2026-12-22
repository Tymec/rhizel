import {
  type PlantIconName,
  type Profile,
  SPECIES_STAGES,
  type Species,
  SpeciesSchema,
  type SpeciesView,
} from "@rhizel/shared";
import { num, str } from "../fields";

export const RANGE_METRICS = ["ph", "ec", "water_c", "water_every_days", "humidity_pct", "lux", "dli"] as const;
export type RangeMetric = (typeof RANGE_METRICS)[number];

export type ProfileDraft = {
  ranges: Record<RangeMetric, [string, string]>;
  fertilize_every_days: string;
  /** Settling-in days: no field for it here, carried through so a save or a copy doesn't drop it. */
  recovery_days: string;
  light: string;
  /** The moisture level, in percent, a soil pot is dry at. */
  dry_pct: string;
  notes: string;
};
export type Draft = {
  common: string;
  latin: string;
  kind: string;
  icon: PlantIconName;
  stages: string[];
  profiles: Record<string, ProfileDraft>;
  seedLife: string;
  harvest: boolean;
  /** Empty: not answered, so the reminder to take it off the heat mat comes. */
  afterSprouting: "" | NonNullable<Species["after_sprouting"]>;
  /** Other names ride beside the species data, not inside it: toSpecies leaves them out. */
  aliases: string[];
};

const emptyProfile = (): ProfileDraft => ({
  ranges: Object.fromEntries(RANGE_METRICS.map((m) => [m, ["", ""]])) as ProfileDraft["ranges"],
  fertilize_every_days: "",
  recovery_days: "",
  light: "",
  dry_pct: "",
  notes: "",
});

/** A dry level is empty (left to the default) or a whole number of percent, 0 to 100. */
export function dryPctValid(s: string): boolean {
  if (!s.trim()) return true;
  const n = num(s);
  return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 100;
}

function profileDraft(p: Profile | undefined): ProfileDraft {
  const d = emptyProfile();
  if (!p) return d;
  for (const m of RANGE_METRICS) if (p[m]) d.ranges[m] = [str(p[m]![0]), str(p[m]![1])];
  return {
    ...d,
    fertilize_every_days: str(p.fertilize_every_days),
    recovery_days: str(p.recovery_days),
    light: p.light ?? "",
    dry_pct: str(p.dry_pct),
    notes: p.notes ?? "",
  };
}

export function toDraft(s?: Species | SpeciesView, common = ""): Draft {
  const keys = ["default", ...SPECIES_STAGES];
  return {
    common: s?.names.common ?? common,
    latin: s?.names.latin ?? "",
    kind: s?.kind ?? "hydro",
    icon: s?.icon ?? "seedling",
    stages: s?.stages ?? ["seedling", "vegetative"],
    profiles: Object.fromEntries(keys.map((k) => [k, profileDraft(s?.profiles[k])])),
    seedLife: str(s?.seed_life_years),
    harvest: s?.harvest !== false,
    afterSprouting: s?.after_sprouting ?? "",
    aliases: s && "aliases" in s ? s.aliases : [],
  };
}

/** "Basil (Genovese)" → "basil-genovese" */
export const slugify = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function toProfile(d: ProfileDraft): Profile | undefined {
  const p: Record<string, unknown> = {};
  for (const m of RANGE_METRICS) {
    const [lo, hi] = d.ranges[m];
    if (lo.trim() !== "" || hi.trim() !== "") p[m] = [num(lo), num(hi)];
  }
  if (d.fertilize_every_days.trim()) p.fertilize_every_days = num(d.fertilize_every_days);
  if (d.recovery_days.trim()) p.recovery_days = num(d.recovery_days);
  if (d.light) p.light = d.light;
  if (d.dry_pct.trim()) p.dry_pct = num(d.dry_pct);
  if (d.notes.trim()) p.notes = d.notes.trim();
  return Object.keys(p).length ? (p as Profile) : undefined;
}

export function toSpecies(d: Draft, id: string) {
  const stages = SPECIES_STAGES.filter((s) => d.stages.includes(s)); // keep the canonical order
  const profiles: Record<string, Profile> = {};
  for (const k of ["default", ...stages]) {
    const p = toProfile(d.profiles[k]!);
    if (p) profiles[k] = p;
  }
  return SpeciesSchema.safeParse({
    id,
    names: { common: d.common.trim(), ...(d.latin.trim() ? { latin: d.latin.trim() } : {}) },
    kind: d.kind,
    stages,
    profiles,
    icon: d.icon,
    // Cleared on purpose is null, so the built-in value isn't filled back in.
    seed_life_years: d.seedLife.trim() ? num(d.seedLife) : null,
    // Always sent: a missing key keeps the stored value, so a yes could never switch it back on.
    harvest: d.harvest,
    after_sprouting: d.afterSprouting || null,
  });
}
