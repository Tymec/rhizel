import type { PlantIconName, SpeciesStage } from "@rhizel/shared";

/** The four things a new plant kind can be like. Each one fills in sensible care to start from. */
export const KIND_PICKS = ["leafy", "succulent", "flowering", "food"] as const;
export type KindPick = (typeof KIND_PICKS)[number];

/** What the form's "Grows in" holds: the stored species kind. */
export type Grows = "soil" | "hydro" | "both";

type Pair = readonly [number, number];

type Preset = {
  icon: PlantIconName;
  water: Pair;
  /** A resting plant is watered less. */
  dormantWater?: Pair;
  light: "low" | "medium" | "bright_indirect" | "direct";
  feed: number;
  stages: readonly SpeciesStage[];
  harvest: boolean;
  /** EC when the plant grows in water. */
  ec: Pair;
};

export const KIND_PRESETS: Record<KindPick, Preset> = {
  leafy: {
    icon: "foliage",
    water: [7, 10],
    light: "bright_indirect",
    feed: 28,
    stages: ["rooting", "growing", "dormant"],
    harvest: false,
    ec: [0.6, 1.2],
  },
  succulent: {
    icon: "cactus",
    water: [14, 21],
    dormantWater: [28, 42],
    light: "direct",
    feed: 60,
    stages: ["growing", "dormant"],
    harvest: false,
    ec: [0.6, 1.2],
  },
  flowering: {
    icon: "flower",
    water: [7, 10],
    light: "bright_indirect",
    feed: 21,
    stages: ["growing", "flowering", "dormant"],
    harvest: false,
    ec: [0.6, 1.2],
  },
  food: {
    icon: "herb",
    water: [3, 5],
    light: "direct",
    feed: 14,
    stages: ["seedling", "vegetative", "flowering", "fruiting"],
    harvest: true,
    ec: [1.0, 1.8],
  },
};

export const WATER_PH: Pair = [5.8, 6.5];

/** The values a pick fills, as the form's text boxes hold them. */
export type Fill = {
  icon: PlantIconName;
  harvest: boolean;
  stages: SpeciesStage[];
  water: [string, string];
  /** The "dormant" stage's own watering; empty unless the pick has one. */
  dormantWater: [string, string];
  light: string;
  feed: string;
  ph: [string, string];
  ec: [string, string];
};

const pair = (p?: Pair): [string, string] => (p ? [String(p[0]), String(p[1])] : ["", ""]);

/** A plant grown in water or both gets a pH and an EC to start from; in soil neither applies. */
export const inWater = (grows: Grows) => grows === "hydro" || grows === "both";

export function kindFill(pick: KindPick, grows: Grows): Fill {
  const p = KIND_PRESETS[pick];
  const wet = inWater(grows);
  return {
    icon: p.icon,
    harvest: p.harvest,
    stages: [...p.stages],
    water: pair(p.water),
    dormantWater: pair(p.dormantWater),
    light: p.light,
    feed: String(p.feed),
    ph: wet ? pair(WATER_PH) : ["", ""],
    ec: wet ? pair(p.ec) : ["", ""],
  };
}
