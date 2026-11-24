export const ROOM = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Spare room",
  sort: 0,
  notes: null,
  created_at: "2026-01-01T00:00:00Z",
};
export const SYS_ID = "22222222-2222-4222-8222-222222222222";

export const system = (over: Record<string, unknown> = {}) => ({
  id: SYS_ID,
  location_id: ROOM.id,
  rack_id: null,
  type: "dwc",
  name: "DWC tote A",
  status: "active",
  container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 18 },
  layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
  water_risk_override: null,
  notes: null,
  retired_at: null,
  created_at: "2026-01-01T00:00:00Z",
  water_risk: "static",
  reservoir: { id: "r1", volume_l: 18 },
  sites: ["R1C1", "R1C2", "R1C3", "R2C1", "R2C2", "R2C3"].map((k, i) => ({
    id: `s${i}`,
    site_key: k,
    status: "active",
  })),
  leak_test: { passed_at: "2026-01-02T00:00:00Z", note: null, stale: false },
  ...over,
});

export const plant = (over: Record<string, unknown> = {}) => ({
  id: "33333333-3333-4333-8333-333333333333",
  name: "Habanero 1",
  species: { id: "capsicum-chinense", common: "Habanero", latin: "Capsicum chinense" },
  cultivar: "Orange",
  origin: "seed",
  origin_batch_id: null,
  parent_plant_id: null,
  acquired_at: "2026-08-01",
  status: "alive",
  ended_at: null,
  end_reason: null,
  care_overrides: {},
  stage: { stage: "fruiting", since: "2026-10-01T00:00:00Z" },
  placement: {
    type: "site",
    site_id: "s0",
    site_key: "R1C1",
    system_id: SYS_ID,
    system_name: "DWC tote A",
    location_id: ROOM.id,
    since: "2026-09-01T00:00:00Z",
  },
  photo_thumb: null,
  open_issues: 0,
  parent: null,
  children: 0,
  tracking: "full",
  recovery: null,
  modifiers: [],
  last_repot: null,
  ...over,
});

export const species = [
  {
    id: "capsicum-chinense",
    names: { common: "Habanero", latin: "Capsicum chinense" },
    kind: "hydro",
    stages: ["germinating", "seedling", "vegetative", "flowering", "fruiting"],
    profiles: {},
    icon: "pepper",
    source: "builtin",
    edited: false,
  },
  {
    id: "monstera-deliciosa",
    names: { common: "Monstera", latin: "Monstera deliciosa" },
    kind: "both",
    stages: ["rooting", "vegetative"],
    profiles: {},
    icon: "foliage",
    source: "builtin",
    edited: false,
  },
];

export const VESSEL_ID = "55555555-5555-4555-8555-555555555555";
export const vessel = (over: Record<string, unknown> = {}) => ({
  id: VESSEL_ID,
  location_id: ROOM.id,
  name: "Cube tray",
  kind: "cube_tray",
  medium: "rockwool",
  status: "active",
  plant_count: 0,
  display_count: 0,
  active_batches: 1,
  ...over,
});

export const BATCH_ID = "88888888-8888-4888-8888-888888888888";
export const batch = (over: Record<string, unknown> = {}) => ({
  id: BATCH_ID,
  vessel_id: VESSEL_ID,
  species_id: "capsicum-chinense",
  cultivar: "Orange",
  seed_source: null,
  sown_at: "2026-10-18",
  sown_count: 12,
  pretreatment: {},
  status: "active",
  given_away: 0,
  composted: 0,
  counts: [
    { time: "2026-10-25T10:00:00Z", sprouted: 3, alive: 3 },
    { time: "2026-11-01T10:00:00Z", sprouted: 6, alive: 6 },
  ],
  graduated: 2,
  remaining: 4,
  germination_rate: 0.5,
  first_sprout_on: null,
  days_to_first_sprout: 7,
  ...over,
});
