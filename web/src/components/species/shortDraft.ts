import type { Species } from "@rhizel/shared";
import { type Grows, inWater, type KindPick, kindFill } from "./kindPresets";
import { type Draft, toDraft } from "./speciesDraft";

/** The fields a pick fills. Once the grower edits one, a later pick leaves it alone. */
export const FILL_KEYS = ["icon", "harvest", "stages", "water", "dormantWater", "light", "feed", "ph", "ec"] as const;
export type FillKey = (typeof FILL_KEYS)[number];

export type ShortDraft = Draft & {
  pick: KindPick;
  /** Fields the grower changed (or copied from another kind): the pick no longer fills these. */
  touched: FillKey[];
  /** The kind care was copied from, "" if none. */
  copied: string;
  /** Show every stage, not just the pick's. */
  moreStages: boolean;
};

/** The draft with the pick's values in every field the grower hasn't touched; `kind` is "Grows in". */
export function refill(d: ShortDraft): ShortDraft {
  const f = kindFill(d.pick, d.kind as Grows);
  const free = (k: FillKey) => !d.touched.includes(k);
  const def = d.profiles.default!;
  const dormant = d.profiles.dormant!;
  return {
    ...d,
    icon: free("icon") ? f.icon : d.icon,
    harvest: free("harvest") ? f.harvest : d.harvest,
    stages: free("stages") ? f.stages : d.stages,
    profiles: {
      ...d.profiles,
      default: {
        ...def,
        ranges: {
          ...def.ranges,
          water_every_days: free("water") ? f.water : def.ranges.water_every_days,
          ph: free("ph") ? f.ph : def.ranges.ph,
          ec: free("ec") ? f.ec : def.ranges.ec,
        },
        light: free("light") ? f.light : def.light,
        fertilize_every_days: free("feed") ? f.feed : def.fertilize_every_days,
      },
      dormant: {
        ...dormant,
        ranges: {
          ...dormant.ranges,
          water_every_days: free("dormantWater") ? f.dormantWater : dormant.ranges.water_every_days,
        },
      },
    },
  };
}

export function initialShort(common: string, grows: Grows): ShortDraft {
  return refill({
    ...toDraft(undefined, common),
    kind: grows,
    seedLife: "",
    pick: "leafy",
    touched: [],
    copied: "",
    moreStages: false,
  });
}

/** Marks a field as the grower's own. */
export const touch = (d: ShortDraft, ...keys: FillKey[]): ShortDraft => ({
  ...d,
  touched: [...new Set([...d.touched, ...keys])],
});

/** Copy care from another kind: everything the pick would fill, now from that kind (its name and Latin name stay). */
export function copyCare(d: ShortDraft, from: Species): ShortDraft {
  const c = toDraft(from);
  // pH and EC are the grower's own only when the source has them: otherwise Grows in water still fills them.
  const has = (m: "ph" | "ec") => c.profiles.default!.ranges[m].some((v) => v !== "");
  const keys = FILL_KEYS.filter((k) => (k === "ph" ? has("ph") : k === "ec" ? has("ec") : true));
  return touch(
    {
      ...d,
      icon: c.icon,
      harvest: c.harvest,
      stages: c.stages,
      profiles: c.profiles,
      copied: from.id,
    },
    ...keys,
  );
}

/**
 * The draft as it is saved: a kind grown in soil has no pH, EC or water temperature, so values left in those hidden
 * boxes (copied from another kind, or typed before Grows in changed) are not sent.
 */
export function forSave(d: ShortDraft): ShortDraft {
  if (inWater(d.kind as Grows)) return d;
  const profiles = Object.fromEntries(
    Object.entries(d.profiles).map(([k, p]) => [
      k,
      { ...p, ranges: { ...p.ranges, ph: ["", ""], ec: ["", ""], water_c: ["", ""] } },
    ]),
  ) as ShortDraft["profiles"];
  return { ...d, profiles };
}
