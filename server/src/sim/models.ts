import type { Meta, SafetyPayload, SafetyState } from "@rhizel/protocol";
import { type PotType, type SimKind, WAKE_DEFAULT_S } from "@rhizel/shared";

/** A value the fault script holds, a sensor it silences, or a quality it forces, until `until` (ms). */
type Override = { value?: number | boolean; quality?: string; drop?: true; until: number };
type Ramp = { from: number; to: number; start: number; end: number };

/** Simulated safety state machine (rack master & bus_member nodes, M5c §3.4). */
export type SimSafetyState = {
  state: SafetyState;
  since: number;
  latched_sources: string[];
  maint_sources: string[];
  maint_dry_since: Record<string, number>;
  safe_hold: boolean;
  silenced_until: number | null;
  test_entity: string | null;
  test_until: number | null;
  maintenance: { scope: string; until: number; by: "ui" | "button" }[];
  bus: "ok" | "tripped";
  bus_role: "master" | "member";
  bus_disagree: boolean;
  bus_lost_cleared_at: number | null;
  rack_peers: string[];
};

/** Everything a simulated node remembers (kept in node.sim, so a restart picks up where it left off). */
export type SimState = {
  kind: SimKind;
  /** Its broker login (simulated logins are the server's own; never exported). */
  password: string;
  /** Battery nodes: the wake interval it runs with (from its config). */
  report_s?: number;
  /** Pot nodes: what kind of pot it sits in. Absent in older states, which read as soil. */
  pot_type?: PotType;
  /** Unit nodes: chemistry cycle interval (from config/desired). */
  chem_s?: number;
  /** Unit nodes: TDS conversion factor (from config/desired). */
  tds_factor?: number;
  /** Simulated status light state (from set_attention cmd). */
  light_state?: { state: string; color: string; since?: number };
  /** Rack / bus_member safety state machine (M5c). */
  safety?: SimSafetyState;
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
  /** Pot nodes: what a wake that couldn't connect kept for the next one (oldest first). */
  buffer?: SimBuffer;
  /** Pot nodes: the last `set_attention` the server answered a wake with. */
  attention?: { state: string; color: string; since?: number };
  /** Last config rev it applied. */
  rev?: number;
};

export type SimReading = { entity: string; val: number | boolean; q: string; volts?: number };
/** A reading kept while offline, with the time (whole seconds) it was taken. */
export type BufferedReading = SimReading & { ts: number };
export type SimBuffer = { readings: BufferedReading[]; presses: number[] };
/** The most readings a node keeps while it can't connect; the oldest go first. */
export const BUFFER_MAX = 200;

/** Float pots: the level fraction above which the float reads "wet". Hydroculture's mark sits lower. */
const FLOAT_MARK: Record<Exclude<PotType, "soil_pot">, number> = {
  hydroculture: 0.15,
  kratky: 0.4,
  water_culture: 0.4,
};
const FLOAT_DROP_PER_DAY = 0.06;

export const potTypeOf = (s: SimState): PotType => s.pot_type ?? "soil_pot";

const DAY_S = 86_400;
const START: Record<SimKind, Record<string, number>> = {
  unit: { ph: 6.0, ec: 1.4, level: 1 },
  pot: { soil_moisture: 60, battery: 100 },
  rack: {},
  bus_member: {},
};
/** Level fraction above which the low and critical marks read "above" (XKC-Y25 on the wall). */
const LOW_MARK = 0.8;
const CRITICAL_MARK = 0.5;
const RAMP_MS = 5 * 60_000;

export function initialSafetyState(kind: "rack" | "bus_member", now: Date): SimSafetyState {
  return {
    state: "ARMED",
    since: Math.floor(now.getTime() / 1000),
    latched_sources: [],
    maint_sources: [],
    maint_dry_since: {},
    safe_hold: false,
    silenced_until: null,
    test_entity: null,
    test_until: null,
    maintenance: [],
    bus: "ok",
    bus_role: kind === "rack" ? "master" : "member",
    bus_disagree: false,
    bus_lost_cleared_at: null,
    rack_peers: [],
  };
}

export function initialState(kind: SimKind, password: string, now: Date, potType: PotType = "soil_pot"): SimState {
  const base = { ...START[kind] };
  if (kind === "pot" && potType !== "soil_pot") {
    delete base.soil_moisture;
    base.level = 1;
  }
  return {
    kind,
    password,
    ...(kind === "pot" && { report_s: WAKE_DEFAULT_S, pot_type: potType }),
    ...((kind === "rack" || kind === "bus_member") && { safety: initialSafetyState(kind, now) }),
    base,
    offset: {},
    drift: {},
    ramps: {},
    overrides: {},
  };
}

/** Converts internal SimSafetyState to wire Protocol v0.6 SafetyPayload. */
export function safetyPayloadOf(s: SimSafetyState): SafetyPayload {
  const sources = [...new Set([...s.latched_sources, ...s.maint_sources])];
  return {
    state: s.state,
    since: s.since,
    sources: s.safe_hold && sources.length === 0 ? ["self_check"] : sources,
    bus: s.bus,
    bus_role: s.bus_role,
    silenced_until: s.silenced_until,
    test_entity: s.state === "TEST" ? s.test_entity : null,
    test_until: s.state === "TEST" ? s.test_until : null,
    maintenance: s.maintenance,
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
  } else if (s.kind === "pot") {
    if (potTypeOf(s) === "soil_pot") b.soil_moisture = clamp(b.soil_moisture! - (8 / DAY_S) * dt, 5, 100);
    else b.level = clamp(b.level! - (FLOAT_DROP_PER_DAY / DAY_S) * dt, 0, 1);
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
  } else if (s.kind === "pot") {
    if (potTypeOf(s) === "soil_pot" && kind === "water") b.soil_moisture = 80;
    if (potTypeOf(s) !== "soil_pot" && kind === "top_up") b.level = 1;
  }
  return s;
}

/** What the node would publish now: the model's values, then the fault script's overrides. */
export function readings(s: SimState, now: Date): SimReading[] {
  const b = s.base;
  const off = (k: string) => s.offset[k] ?? 0;
  const wave = dayWave(now);
  const h = hours(now);
  let model: SimReading[];
  if (s.kind === "unit") {
    model = [
      { entity: "ph", val: round(clamp(b.ph!, 0, 14), 2), q: "ok" },
      { entity: "ec", val: round(clamp(b.ec!, 0, 20), 2), q: "ok" },
      { entity: "water_temp", val: round(20 + 1.5 * wave + off("water_temp"), 1), q: "ok" },
      { entity: "level_low", val: b.level! > LOW_MARK, q: "ok" },
      { entity: "level_critical", val: b.level! > CRITICAL_MARK, q: "ok" },
    ];
  } else if (s.kind === "pot") {
    const type = potTypeOf(s);
    const ambient: SimReading[] = [
      { entity: "air_temp", val: round(21.5 + 2.5 * wave + off("air_temp"), 1), q: "ok" },
      { entity: "air_rh", val: round(clamp(55 - 10 * wave + off("air_rh"), 0, 100), 0), q: "ok" },
      {
        entity: "light",
        val: round(Math.max(0, h >= 6 && h <= 20 ? 8400 * Math.sin((Math.PI * (h - 6)) / 14) : 0) + off("light"), 0),
        q: "ok",
      },
    ];
    const battery: SimReading = {
      entity: "battery",
      val: round(b.battery!, 1),
      q: "ok",
      volts: round(3.4 + (0.8 * b.battery!) / 100, 2),
    };
    if (type === "soil_pot")
      model = [
        ...ambient,
        { entity: "soil_moisture", val: round(b.soil_moisture!, 0), q: "ok" },
        { entity: "soil_temp", val: round(19 + 1.5 * wave + off("soil_temp"), 1), q: "ok" },
        battery,
      ];
    else
      model = [
        { entity: "level_pot", val: b.level! > FLOAT_MARK[type], q: "ok" },
        ...(type === "hydroculture"
          ? []
          : [{ entity: "water_temp", val: round(20 + 1.5 * wave + off("water_temp"), 1), q: "ok" }]),
        ...ambient,
        battery,
      ];
  } else if (s.kind === "rack") {
    model = [
      { entity: "leak_tray_1", val: false, q: "ok" },
      { entity: "leak_tray_2", val: false, q: "ok" },
      { entity: "leak_t2_1", val: false, q: "ok" },
      { entity: "leak_floor", val: false, q: "ok" },
      { entity: "air_temp", val: round(21.5 + 2.0 * wave + off("air_temp"), 1), q: "ok" },
      { entity: "air_rh", val: round(clamp(54 - 8 * wave + off("air_rh"), 0, 100), 0), q: "ok" },
    ];
  } else {
    model = [
      { entity: "leak_base", val: false, q: "ok" },
      { entity: "level_high", val: false, q: "ok" },
    ];
  }
  const t = now.getTime();
  return model.flatMap((r) => {
    const o = s.overrides[r.entity];
    if (!o || o.until <= t) {
      if (s.safety?.state === "TEST" && s.safety.test_entity === r.entity) return [{ ...r, q: "test" }];
      return [r];
    }
    if (o.drop) return [];
    const baseQ = o.quality ?? (s.safety?.state === "TEST" && s.safety.test_entity === r.entity ? "test" : r.q);
    return [{ ...r, ...(o.value !== undefined && { val: o.value }), q: baseQ }];
  });
}

/** Its self-description, as the firmware publishes it (03 §3 meta, contract change 3). */
export function simMeta(id: string, s: SimState): Meta {
  const fw = { fw: "sim-0.2", hw: "simulated" };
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
  if (s.kind === "rack")
    return {
      v: 1,
      id,
      role: "rack",
      ...fw,
      capabilities: ["safety_bus", "buzzer", "maintenance"],
      entities: [
        { id: "leak_tray_1", kind: "binary_sensor", class: "leak" },
        { id: "leak_tray_2", kind: "binary_sensor", class: "leak" },
        { id: "leak_t2_1", kind: "binary_sensor", class: "leak", binding_role: "t2_containment" },
        { id: "leak_floor", kind: "binary_sensor", class: "leak", binding_role: "floor_sentinel" },
        { id: "air_temp", kind: "sensor", class: "temperature", unit: "°C" },
        { id: "air_rh", kind: "sensor", class: "humidity", unit: "%" },
      ],
    };
  if (s.kind === "bus_member")
    return {
      v: 1,
      id,
      role: "circulator",
      ...fw,
      capabilities: ["safety_bus"],
      entities: [
        { id: "leak_base", kind: "binary_sensor", class: "leak" },
        { id: "level_high", kind: "binary_sensor", class: "water_level" },
      ],
    };
  return {
    v: 1,
    id,
    role: "pot",
    ...fw,
    power: "battery",
    report_s: s.report_s ?? WAKE_DEFAULT_S,
    entities: potEntities(potTypeOf(s)),
  };
}

function potEntities(type: PotType): Meta["entities"] {
  const ambient: Meta["entities"] = [
    { id: "air_temp", kind: "sensor", class: "temperature", unit: "°C" },
    { id: "air_rh", kind: "sensor", class: "humidity", unit: "%" },
    { id: "light", kind: "sensor", class: "illuminance", unit: "lux" },
  ];
  const battery: Meta["entities"] = [{ id: "battery", kind: "sensor", class: "battery", unit: "%" }];
  if (type === "soil_pot")
    return [
      ...ambient,
      { id: "soil_moisture", kind: "sensor", class: "moisture", unit: "%" },
      { id: "soil_temp", kind: "sensor", class: "temperature", unit: "°C" },
      ...battery,
    ];
  return [
    { id: "level_pot", kind: "binary_sensor", class: "water_level" },
    ...(type === "hydroculture"
      ? []
      : [{ id: "water_temp", kind: "sensor" as const, class: "temperature", unit: "°C" }]),
    ...ambient,
    ...battery,
  ];
}
