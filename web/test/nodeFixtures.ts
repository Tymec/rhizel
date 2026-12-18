import { BUILTIN_TEMPLATES, type NodeListItem, type NodeView, type TemplateView } from "@rhizel/shared";

export const waiting: NodeListItem = {
  id: "rz-unit-a1b2c3",
  name: null,
  aliases: [],
  role: "unit",
  simulated: false,
  status: "waiting",
  liveness: "online",
  last_seen_at: "2026-11-25T14:18:00Z",
  next_wake_at: null,
  battery_pct: null,
  system: null,
  login_missing: false,
};
export const unit: NodeListItem = {
  ...waiting,
  id: "rz-unit-0b0c0d",
  name: "Pepper bucket",
  status: "attached",
  system: { id: "11111111-1111-4111-8111-111111111111", name: "Pepper bucket" },
};
export const pot: NodeListItem = {
  id: "rz-pot-9f04e1",
  name: "Monstera pot",
  aliases: [],
  role: "pot",
  simulated: false,
  status: "attached",
  liveness: "asleep",
  last_seen_at: "2026-11-25T14:20:00Z",
  next_wake_at: "2026-11-25T17:20:00Z",
  battery_pct: 82,
  system: { id: "22222222-2222-4222-8222-222222222222", name: "Monstera" },
  login_missing: false,
};
export const basil: NodeListItem = {
  ...pot,
  id: "rz-pot-0e0e0e",
  name: "Basil pot",
  liveness: "offline",
  battery_pct: 14,
  login_missing: true,
};

export const potView: NodeView = {
  ...pot,
  power: "battery",
  report_s: 3600,
  fw: "0.3.1",
  hw: "esp32-s3-mini-1",
  battery_volts: 3.91,
  entities: [
    {
      id: "soil_moisture",
      kind: "sensor",
      class: "moisture",
      unit: "%",
      bound: true,
      value: 44,
      quality: "ok",
      time: "2026-11-25T14:20:00Z",
      day: { min: 41, avg: 49, max: 58 },
      gone: false,
    },
    {
      id: "air_temp",
      kind: "sensor",
      class: "temperature",
      unit: "°C",
      bound: true,
      value: 21.4,
      quality: "ok",
      time: "2026-11-25T14:20:00Z",
      day: { min: 19.2, avg: 21, max: 23.8 },
      gone: false,
    },
    {
      id: "leaf_wetness",
      kind: "sensor",
      class: "wetness",
      unit: null,
      bound: false,
      value: 0.3,
      quality: "ok",
      time: "2026-11-25T14:20:00Z",
      day: null,
      gone: false,
    },
  ],
  config: { rev: 1794650000, reported_rev: 1794640000, pending: true, rejected: null },
  events: [
    { time: "2026-11-25T14:20:00Z", type: "config_applied", data: {} },
    { time: "2026-11-24T09:00:00Z", type: "boot", data: {} },
  ],
  bad: {
    count: 12,
    last: {
      at: "2026-11-25T14:02:00Z",
      topic: "rhizel/rz-pot-9f04e1/e/soil_moisture/state",
      error: "val: expected number, received string",
    },
  },
  risky: false,
  pot: null,
};

/** The four built-ins as the list returns them, then one of the grower's own (two nodes use it). */
export const OWN_TEMPLATE_ID = "33333333-3333-4333-8333-333333333333";
export const ownTemplate: TemplateView = {
  key: OWN_TEMPLATE_ID,
  builtin: false,
  id: OWN_TEMPLATE_ID,
  name: "Big terracotta",
  icon: "🏺",
  pot_type: "soil_pot",
  ports: { a: "moisture", b: "soil_temp" },
  trigger: { mode: "now" },
  button: "watered",
  report_s: 3600,
  light: null,
  node_count: 2,
};
export const templateList: TemplateView[] = [
  { ...BUILTIN_TEMPLATES.soil_pot, node_count: 1 },
  BUILTIN_TEMPLATES.hydroculture,
  { ...BUILTIN_TEMPLATES.kratky, node_count: 1 },
  BUILTIN_TEMPLATES.water_culture,
  ownTemplate,
];
