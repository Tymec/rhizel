import type {
  AlertView,
  AreaView,
  EnvReadingView,
  EquipmentView,
  Extras,
  LightView,
  SafetyOverview,
  Settings,
  WelcomeView,
} from "@rhizel/shared";
import { SETTINGS_DEFAULTS } from "@rhizel/shared";

export const ROOM = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Spare room",
  aliases: [] as string[],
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
  aliases: [],
  heated: null,
  is_test: false,
  status: "active",
  container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 18 },
  layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
  area_id: null,
  area_name: null,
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
  aliases: [],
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
    aliases: [],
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
    aliases: [],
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
  aliases: [],
  heated: null,
  kind: "cube_tray",
  medium: "rockwool",
  status: "active",
  area_id: null,
  area_name: null,
  plant_count: 0,
  display_count: 0,
  active_batches: 1,
  ...over,
});

export const BATCH_ID = "88888888-8888-4888-8888-888888888888";
export const batch = (over: Record<string, unknown> = {}) => ({
  id: BATCH_ID,
  vessel_id: VESSEL_ID,
  aliases: [],
  heated: null,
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
  packet_id: null,
  packet_taken: 0,
  packet_linked_later: false,
  packet: null,
  ...over,
});

export const PACKET_ID = "99999999-9999-4999-8999-999999999999";
export const packet = (over: Record<string, unknown> = {}) => ({
  id: PACKET_ID,
  aliases: [],
  species_id: "capsicum-chinense",
  cultivar: "Habanada",
  source: "Seed swap",
  notes: null,
  packed_on: "2025-03-01",
  bought_on: null,
  count_kind: "exact",
  count: 8,
  used: 0,
  used_up: false,
  used_up_at: null,
  germination_rate: null,
  batches: 0,
  counted_batches: 0,
  hint: null,
  keeps_until: "2028-03-01",
  photo_thumb: null,
  created_at: "2025-04-01T10:00:00Z",
  ...over,
});

const WISH_ID = "77777777-7777-4777-8777-777777777777";
export const wish = (over: Record<string, unknown> = {}) => ({
  id: WISH_ID,
  species_id: null,
  species_text: null,
  cultivar: null,
  form: "seeds",
  source: null,
  link: null,
  from_month: null,
  notes: null,
  ready: true,
  got_at: null,
  got_packet_id: null,
  got_plant_id: null,
  created_at: "2026-11-20T10:00:00Z",
  ...over,
});

export const PRODUCT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const product = (over: Record<string, unknown> = {}) => ({
  id: PRODUCT_ID,
  name: "Part A",
  aliases: [],
  product_role: "nutrient",
  unit: "l",
  dose_per_l: 4,
  dose_by_stage: {},
  notes: null,
  archived_at: null,
  created_at: "2026-11-01T10:00:00Z",
  container: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", size: 5, opened_on: "2026-11-12" },
  used_small: 2000,
  left_pct: 60,
  left_pcs: null,
  ...over,
});

export const EQUIPMENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
/** used_watts follows watts unless given. */
export const equipment = (over: Record<string, unknown> = {}) => {
  const e = {
    id: EQUIPMENT_ID,
    location_id: ROOM.id,
    rack_id: null,
    rack_name: null,
    kind: "light" as EquipmentView["kind"],
    name: "LED panel",
    aliases: [],
    power: "fixed",
    watts: 45,
    hours_per_day: 16,
    in_use_since: "2026-11-01",
    notes: null,
    status: "active",
    retired_at: null,
    serves: [],
    whole_room: false,
    beside: [],
    reaches: { whole_room: false, counts: { systems: 0, vessels: 0, plants: 0 }, areas: [], items: [] },
    level: null,
    level_max: null,
    on_at: null,
    off_at: null,
    setpoint_c: null,
    measured_watts: null,
    measured_level: null,
    latest_probe: null,
    reading_count: 0,
    upkeep: null,
    photo_thumb: null,
    ...over,
  };
  return { ...e, used_watts: "used_watts" in over ? over.used_watts : e.watts };
};

/** A tool (a pH pen, a scale): no power, no reach, nothing to run. */
export const tool = (over: Record<string, unknown> = {}) =>
  equipment({
    kind: "tool",
    name: "pH pen",
    power: "none",
    watts: null,
    hours_per_day: null,
    in_use_since: null,
    ...over,
  });

/** What a vessel, system or batch carries when a heat mat warms it. */
export const HEATED = {
  equipment_id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
  name: "Heat mat",
  setpoint_c: 27,
  probe_c: 25.5,
  probe_time: "2026-12-12T08:00:00Z",
};

/** One reminder rule as `GET /api/care/rules` returns it (a tool's, by default). */
export const rule = (over: Record<string, unknown> = {}) => ({
  id: "rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrr1",
  scope_type: "equipment",
  scope_id: EQUIPMENT_ID,
  kind: "calibrate",
  every_days: 14,
  learn: false,
  text: null,
  enabled: true,
  source: "user",
  ...over,
});

/** One task as `GET /api/tasks` returns it (a tool's, by default). */
export const task = (over: Record<string, unknown> = {}) => ({
  id: "rule:rrrrrrrr-rrrr-4rrr-8rrr-rrrrrrrrrrr1",
  kind: "calibrate",
  text: null,
  scope: { type: "equipment", id: EQUIPMENT_ID, name: "pH pen", room: ROOM.name },
  due: "2026-12-15",
  state: "soon",
  late_days: 0,
  hint: null,
  litres: null,
  source: "rule",
  ...over,
});

/** GET /api/light for a plant: 23k lx, no range, no DLI, unless given. */
export const lightView = (over: Partial<LightView> = {}): LightView => ({
  lux: 23000,
  from: { type: "plant", id: "pppppppp-pppp-4ppp-8ppp-ppppppppppp1", name: "Basil" },
  time: "2026-12-12T08:00:00Z",
  stale: false,
  range: null,
  range_from: null,
  verdict: null,
  dli: null,
  dli_range: null,
  dli_verdict: null,
  changed_since: false,
  ...over,
});

/** One row of GET /api/env-readings. */
export const envReading = (over: Partial<EnvReadingView> = {}): EnvReadingView => ({
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
  target_type: "plant",
  target_id: "pppppppp-pppp-4ppp-8ppp-ppppppppppp1",
  metric: "lux",
  value: 23000,
  time: "2026-12-12T08:00:00Z",
  note: null,
  lights: [],
  ...over,
});

export const AREA_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const AREA2_ID = "dddddddd-dddd-4ddd-8ddd-ddddddddddd2";
/** An area as `GET /api/areas` returns it. */
export const area = (over: Partial<AreaView> = {}): AreaView => ({
  id: AREA_ID,
  location_id: ROOM.id,
  name: "Grow shelf",
  aliases: [],
  kind: "shelf",
  sort: 0,
  systems: 1,
  vessels: 1,
  plants: 0,
  reading_count: 0,
  ...over,
});

/** One row of `GET /api/affects`: a device that reaches a plant, system or vessel. */
export const affects = (over: Record<string, unknown> = {}) => ({
  equipment: { id: EQUIPMENT_ID, name: "LED panel", kind: "light", watts: 45, hours_per_day: 16 },
  via: "area",
  via_name: "Grow shelf",
  position: "under",
  ...over,
});

/** A harvest as the API returns it, with its money fields. */
export const harvest = (over: Record<string, unknown> = {}) => ({
  id: "hhhhhhhh-hhhh-4hhh-8hhh-hhhhhhhhhhh1",
  plant_id: "pppppppp-pppp-4ppp-8ppp-ppppppppppp1",
  harvested_on: "2026-11-20",
  count: null,
  weight_g: 120,
  fruits_g: null,
  quality: null,
  note: null,
  record: false,
  value_minor: 480,
  value_from: "per_kg",
  override_minor: null,
  ...over,
});

export const PHOTO_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
/** A photo as the API returns it (a batch photo by default). */
export const photo = (over: Record<string, unknown> = {}) => {
  const id = String(over.id ?? PHOTO_ID);
  return {
    id,
    owner_type: "batch",
    owner_id: BATCH_ID,
    taken_at: "2026-12-04T10:00:00.000Z",
    caption: "First hooks",
    moved_from: null,
    width: 800,
    height: 600,
    full_url: `/api/photos/${id}/full`,
    thumb_url: `/api/photos/${id}/thumb`,
    ...over,
  };
};
/** n photos, a day apart, newest first, ids ...0001 on. */
export const photos = (n: number, over: Record<string, unknown> = {}) =>
  Array.from({ length: n }, (_, i) =>
    photo({
      id: `eeeeeeee-eeee-4eee-8eee-${String(i + 1).padStart(12, "0")}`,
      taken_at: new Date(Date.UTC(2026, 11, 10 - i, 10)).toISOString(),
      caption: `Photo ${i + 1}`,
      ...over,
    }),
  );
export const galleryPhoto = (over: Record<string, unknown> = {}) => ({
  ...photo(over),
  owner: { type: "batch", id: BATCH_ID, name: "Habanada" },
});
export const galleryPage = (over: Record<string, unknown> = {}) => ({
  photos: [galleryPhoto()],
  total: 1,
  months: { "2026-12": 1 },
  next: null,
  filter_owner: null,
  ...over,
});
export const galleryOwners = (over: Record<string, unknown> = {}) => ({
  total: 1,
  kinds: { plant: 0, batch: 1, system: 0, vessel: 0 },
  owners: [
    {
      type: "batch",
      id: BATCH_ID,
      name: "Habanada",
      count: 1,
      newest_at: "2026-12-04T10:00:00.000Z",
      thumb_url: `/api/photos/${PHOTO_ID}/thumb`,
      active: true,
    },
  ],
  ...over,
});

/** A photo event of a plant's, system's or vessel's timeline, i = 1 the newest. */
export const photoEvent = (i: number, owner = { type: "plant", id: "pppppppp-pppp-4ppp-8ppp-ppppppppppp1" }) => ({
  id: `photo:p${i}`,
  time: new Date(Date.UTC(2026, 11, 10 - i, 10)).toISOString(),
  kind: "photo",
  data: {
    photo_id: `p${i}`,
    owner_type: owner.type,
    owner_id: owner.id,
    caption: `Shot ${i}`,
    thumb_url: `/api/photos/p${i}/thumb`,
    full_url: `/api/photos/p${i}/full`,
  },
});

/** GET /api/settings: the defaults, with the extras all on unless given. */
export const settingsFixture = (
  over: Partial<Omit<Settings, "extras">> & { extras?: Partial<Extras> } = {},
): Settings => ({
  ...SETTINGS_DEFAULTS,
  timezone: "Europe/Warsaw",
  ...over,
  extras: { ...SETTINGS_DEFAULTS.extras, ...over.extras },
});

/** GET /api/safety on an install with nothing to guard; override the summary fields a test cares about. */
export const safetyFixture = (summary: Partial<SafetyOverview["summary"]> = {}): SafetyOverview => ({
  push_ready: false,
  summary: {
    in_use: false,
    water_nodes: false,
    badge: "ok",
    worst_state: "UNMONITORED",
    emergency: false,
    emergency_nodes: [],
    bus_disagreements: 0,
    active_maintenance: 0,
    active_tests: 0,
    tests_due: 0,
    commissioning_gaps: 0,
    total_probes: 0,
    ...summary,
  },
  racks: [],
  unassigned_nodes: [],
  probes: [],
  commissioning: [],
  recent_events: [],
});

/** GET /api/welcome: a fresh install's guide by default. */
export const welcomeFixture = (over: Partial<WelcomeView> = {}): WelcomeView => ({
  show: true,
  first_plant: null,
  care_logged: false,
  reminders_on: false,
  ...over,
});

/** An open alert nobody has said "Got it" to. */
export const alertFixture = (over: Partial<AlertView> = {}): AlertView => ({
  id: "a1",
  scope: { type: "system", id: SYS_ID, name: "Pepper DWC", system_ids: [SYS_ID] },
  kind: "stale_entity",
  metric: null,
  severity: "warning",
  opened_at: "2026-12-10T08:00:00Z",
  closed_at: null,
  acked_at: null,
  value: null,
  limit: null,
  test: false,
  ...over,
});
