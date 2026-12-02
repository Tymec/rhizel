import type { Meta } from "@rhizel/protocol";
import { type SimKind, WAKE_DEFAULT_S } from "@rhizel/shared";

/** A value the fault script holds, a sensor it silences, or a quality it forces, until `until` (ms). */
type Override = { value?: number | boolean; quality?: string; drop?: true; until: number };
type Ramp = { from: number; to: number; start: number; end: number };

/** Everything a simulated node remembers (kept in node.sim, so a restart picks up where it left off). */
export type SimState = {
  kind: SimKind;
  /** Its broker login (simulated logins are the server's own; never exported). */
  password: string;
  /** Battery nodes: the wake interval it runs with (from its config). */
  report_s?: number;
  /** Unit nodes: chemistry cycle interval (from config/desired). */
  chem_s?: number;
  /** Unit nodes: TDS conversion factor (from config/desired). */
  tds_factor?: number;
  /** Simulated status light state (from set_attention cmd). */
  light_state?: { state: string; color: string; since?: number };
  /** Slow-moving values: pH, EC, level (0–1 of the container), soil moisture, battery. */
  base: Record<string, number>;
  /** Day-cycle values get an offset the drift moves instead. */
  offset: Record<string, number>;
  /** Extra change per hour, set by the fault script. */
  drift: Record<string, number>;
  /** A logged dose moving a value over a few minutes. */
  ramps: Record<string, Ramp>;
  overrides: Record<string, Override>;
  /** The node is off the network until then (ms). */
  offline_until?: number;
  /** Last config rev it applied. */
  rev?: number;
};

export type SimReading = { entity: string; val: number | boolean; q: string; volts?: number };

const DAY_S = 86_400;
const START = {
  unit: { ph: 6.0, ec: 1.4, level: 1 },
  pot: { soil_moisture: 60, battery: 100 },
} as const;
/** Level fraction above which the low and critical marks read "above" (XKC-Y25 on the wall). */
const LOW_MARK = 0.8;
const CRITICAL_MARK = 0.5;
const RAMP_MS = 5 * 60_000;

export function initialState(kind: SimKind, password: string, _now: Date): SimState {
  return {
    kind,
    password,
    ...(kind === "pot" && { report_s: WAKE_DEFAULT_S }),
    base: { ...START[kind] },
    offset: {},
    drift: {},
    ramps: {},
    overrides: {},
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const hours = (d: Date) => d.getHours() + d.getMinutes() / 60;
/** -1 … 1 over the day, highest mid-afternoon. */
const dayWave = (d: Date) => Math.sin((2 * Math.PI * (hours(d) - 9)) / 24);

/** Advances the model by `dt` seconds to `now`: slow drift, logged doses, expired faults. Returns a new state. */
export function step(prev: SimState, dt: number, now: Date): SimState {
  const s: SimState = structuredClone(prev);
  const b = s.base;
  if (s.kind === "unit") {
    b.ph! += (0.05 / DAY_S) * dt;
    b.ec! += ((b.ec! * 0.02) / DAY_S) * dt;
    b.level = clamp(b.level! - (0.04 / DAY_S) * dt, 0, 1);
  } else {
    b.soil_moisture = clamp(b.soil_moisture! - (8 / DAY_S) * dt, 5, 100);
    b.battery = clamp(b.battery! - (0.3 / DAY_S) * dt, 0, 100);
  }
  for (const [entity, perHour] of Object.entries(s.drift)) {
    const into = entity in b ? b : s.offset;
    into[entity] = (into[entity] ?? 0) + (perHour * dt) / 3600;
  }
  const t = now.getTime();
  for (const [k, r] of Object.entries(s.ramps)) {
    if (t >= r.end) {
      b[k] = r.to;
      delete s.ramps[k];
    } else b[k] = r.from + ((r.to - r.from) * (t - r.start)) / (r.end - r.start);
  }
  for (const [k, o] of Object.entries(s.overrides)) if (o.until <= t) delete s.overrides[k];
  if (s.offline_until && s.offline_until <= t) delete s.offline_until;
  return s;
}

/** Care logged on the system the node is attached to nudges it (design §7). */
export function onCare(prev: SimState, kind: string, data: Record<string, unknown>, now: Date): SimState {
  const s: SimState = structuredClone(prev);
  const b = s.base;
  const ramp = (k: string, to: number) => {
    s.ramps[k] = { from: b[k] ?? to, to, start: now.getTime(), end: now.getTime() + RAMP_MS };
  };
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  if (s.kind === "unit") {
    if (kind === "ph_adjust") ramp("ph", num(data.ph_after) ?? b.ph! - 0.3);
    if (kind === "ec_adjust") ramp("ec", num(data.ec_after) ?? b.ec! + 0.2);
    if (kind === "fertilize") ramp("ec", b.ec! + 0.2);
    if (kind === "top_up") {
      b.level = 1;
      b.ec = b.ec! * 0.9;
    }
    if (kind === "reservoir_change") {
      Object.assign(b, START.unit);
      s.ramps = {};
    }
  } else if (kind === "water") b.soil_moisture = 80;
  return s;
}

/** What the node would publish now: the model's values, then the fault script's overrides. */
export function readings(s: SimState, now: Date): SimReading[] {
  const b = s.base;
  const off = (k: string) => s.offset[k] ?? 0;
  const wave = dayWave(now);
  const h = hours(now);
  const model: SimReading[] =
    s.kind === "unit"
      ? [
          { entity: "ph", val: round(clamp(b.ph!, 0, 14), 2), q: "ok" },
          { entity: "ec", val: round(clamp(b.ec!, 0, 20), 2), q: "ok" },
          { entity: "water_temp", val: round(20 + 1.5 * wave + off("water_temp"), 1), q: "ok" },
          { entity: "level_low", val: b.level! > LOW_MARK, q: "ok" },
          { entity: "level_critical", val: b.level! > CRITICAL_MARK, q: "ok" },
        ]
      : [
          { entity: "air_temp", val: round(21.5 + 2.5 * wave + off("air_temp"), 1), q: "ok" },
          { entity: "air_rh", val: round(clamp(55 - 10 * wave + off("air_rh"), 0, 100), 0), q: "ok" },
          {
            entity: "light",
            val: round(
              Math.max(0, h >= 6 && h <= 20 ? 8400 * Math.sin((Math.PI * (h - 6)) / 14) : 0) + off("light"),
              0,
            ),
            q: "ok",
          },
          { entity: "soil_moisture", val: round(b.soil_moisture!, 0), q: "ok" },
          { entity: "battery", val: round(b.battery!, 1), q: "ok", volts: round(3.4 + (0.8 * b.battery!) / 100, 2) },
        ];
  const t = now.getTime();
  return model.flatMap((r) => {
    const o = s.overrides[r.entity];
    if (!o || o.until <= t) return [r];
    if (o.drop) return [];
    return [{ ...r, ...(o.value !== undefined && { val: o.value }), ...(o.quality && { q: o.quality }) }];
  });
}

/** Its self-description, as the firmware publishes it (03 §3 meta, contract change 3). */
export function simMeta(id: string, s: SimState): Meta {
  const fw = { fw: "sim-0.1", hw: "simulated" };
  if (s.kind === "unit")
    return {
      v: 1,
      id,
      role: "unit",
      ...fw,
      entities: [
        { id: "ph", kind: "sensor", class: "ph" },
        { id: "ec", kind: "sensor", class: "ec", unit: "mS/cm" },
        { id: "water_temp", kind: "sensor", class: "temperature", unit: "°C" },
        { id: "level_low", kind: "binary_sensor", class: "water_level" },
        { id: "level_critical", kind: "binary_sensor", class: "water_level" },
      ],
    };
  return {
    v: 1,
    id,
    role: "pot",
    ...fw,
    power: "battery",
    report_s: s.report_s ?? WAKE_DEFAULT_S,
    entities: [
      { id: "air_temp", kind: "sensor", class: "temperature", unit: "°C" },
      { id: "air_rh", kind: "sensor", class: "humidity", unit: "%" },
      { id: "light", kind: "sensor", class: "illuminance", unit: "lux" },
      { id: "soil_moisture", kind: "sensor", class: "moisture", unit: "%" },
      { id: "battery", kind: "sensor", class: "battery", unit: "%" },
    ],
  };
}
