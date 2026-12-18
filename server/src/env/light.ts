import {
  type AreaLux,
  dliFrom,
  effectiveProfile,
  type LampState,
  LIGHT_FALLBACK,
  type LightQuery,
  type LightResult,
  type LightView,
  type Profile,
  type Range,
  type Species,
  type SpeciesStage,
  STALE_LIGHT_DAYS,
  verdictFor,
} from "@rhizel/shared";
import { and, desc, eq, or } from "drizzle-orm";
import { clockNow } from "../clock.js";
import type { Executor } from "../db/client.js";
import { area, envReading, plant, plantStage, seedBatch, species, system, vessel } from "../db/schema.js";
import { NotFoundError } from "../errors.js";
import { latestDeviceFor, latestEnvAny } from "../external/read.js";
import { affectsOf, spotOf } from "../gear/reach.js";
import { snapshotLights } from "./readings.js";

/** A plant's lux range for its stage: the profile's own, a plant override, else the band of its `light` level. */
export function rangeFor(
  data: Pick<Species, "profiles">,
  stage: SpeciesStage,
  overrides: Record<string, Profile> = {},
): { range: Range | null; range_from: LightView["range_from"]; dli_range: Range | null } {
  const profile = effectiveProfile(data, stage, overrides);
  const overridden = overrides.default?.lux ?? overrides[stage]?.lux;
  const range: Range | null = profile.lux ?? (profile.light ? LIGHT_FALLBACK[profile.light] : null);
  const range_from: LightView["range_from"] = profile.lux
    ? overridden
      ? "override"
      : "stage"
    : profile.light
      ? "light"
      : null;
  return { range, range_from, dli_range: profile.dli ?? null };
}

/** jsonb doesn't keep key order: compare field by field. */
const key = (l: LampState) => [l.equipment_id, l.level, l.level_max, l.on_at, l.off_at].join("|");
const same = (a: LampState[], b: LampState[]) =>
  a.length === b.length && [...a.map(key)].sort().every((k, i) => k === [...b.map(key)].sort()[i]);

/**
 * A plant's light: the newest lux reading among the plant, what holds it (system or vessel) and that one's area, ties
 * to the most specific. Older than 30 days it keeps its date but gets no verdict. DLI only when a lamp with hours
 * reaches it (under or beside). Nothing for an ended or unplaced plant. Other things answer with their own latest lux.
 */
export async function lightOf(tx: Executor, q: LightQuery, now = clockNow()): Promise<LightResult> {
  if (q.type !== "plant") {
    let type: "system" | "vessel" | "area" = q.type === "batch" ? "vessel" : q.type;
    let id = q.id;
    if (q.type === "batch") {
      const [b] = await tx.select({ v: seedBatch.vesselId }).from(seedBatch).where(eq(seedBatch.id, q.id));
      if (!b) throw new NotFoundError("No such batch");
      id = b.v;
      type = "vessel";
    } else {
      const table = { system, vessel, area }[type];
      const [r] = await tx.select({ id: table.id }).from(table).where(eq(table.id, id));
      if (!r) throw new NotFoundError(`No such ${type}`);
    }
    return { lux: (await latestEnvAny(tx, { type, id }, "lux", now)) as AreaLux | null };
  }
  const spot = await spotOf(tx, { type: "plant", id: q.id });
  if (!spot) return { light: null };
  const places = [
    { type: "plant" as const, id: q.id, rank: 3 },
    { type: spot.home.type as "system" | "vessel", id: spot.home.id, rank: 2 },
    ...(spot.area ? [{ type: "area" as const, id: spot.area, rank: 1 }] : []),
  ];
  const rows = await tx
    .select()
    .from(envReading)
    .where(
      and(
        eq(envReading.metric, "lux"),
        or(...places.map((p) => and(eq(envReading.targetType, p.type), eq(envReading.targetId, p.id)))),
      ),
    )
    .orderBy(desc(envReading.time), desc(envReading.id));
  // Device values (MQ) count as readings of the place they were stored under; a hand reading wins a tie.
  const device = await latestDeviceFor(tx, places, "lux", now);
  type Candidate = {
    targetType: string;
    targetId: string;
    time: Date;
    value: number;
    row: (typeof rows)[number] | null;
    dev: (typeof device)[number] | null;
  };
  const candidates: Candidate[] = [
    ...rows.map((r) => ({ ...r, row: r, dev: null })),
    ...device.map((d) => ({ targetType: d.type, targetId: d.id, time: d.time, value: d.value, row: null, dev: d })),
  ];
  const rank = (r: Candidate) =>
    places.find((p) => p.type === r.targetType && p.id === r.targetId)!.rank * 2 + (r.row ? 1 : 0);
  const pick = candidates.reduce<Candidate | null>(
    (b, r) => (!b || r.time > b.time || (+r.time === +b.time && rank(r) > rank(b)) ? r : b),
    null,
  );
  if (!pick) return { light: null };
  const { row: best, dev } = pick;

  const names = new Map<string, string>();
  const [pl] = await tx
    .select({ name: plant.name, speciesId: plant.speciesId, overrides: plant.careOverrides })
    .from(plant)
    .where(eq(plant.id, q.id));
  names.set(`plant:${q.id}`, pl!.name);
  if (spot.home.type === "system") {
    const [r] = await tx.select({ name: system.name }).from(system).where(eq(system.id, spot.home.id));
    names.set(`system:${spot.home.id}`, r?.name ?? "");
  } else {
    const [r] = await tx.select({ name: vessel.name }).from(vessel).where(eq(vessel.id, spot.home.id));
    names.set(`vessel:${spot.home.id}`, r?.name ?? "");
  }
  if (spot.area) {
    const [r] = await tx.select({ name: area.name }).from(area).where(eq(area.id, spot.area));
    names.set(`area:${spot.area}`, r?.name ?? "");
  }

  const [sp] = await tx.select({ data: species.data }).from(species).where(eq(species.id, pl!.speciesId));
  const [st] = await tx
    .select({ stage: plantStage.stage })
    .from(plantStage)
    .where(eq(plantStage.plantId, q.id))
    .orderBy(desc(plantStage.time))
    .limit(1);
  const r =
    sp && st
      ? rangeFor(sp.data as Species, st.stage as SpeciesStage, (pl!.overrides ?? {}) as Record<string, Profile>)
      : { range: null, range_from: null, dli_range: null };

  const stale = now.getTime() - pick.time.getTime() > STALE_LIGHT_DAYS * 86_400_000 || (dev?.stale ?? false);
  const lux = pick.value;

  const reaching = (await affectsOf(tx, { type: "plant", id: q.id })).filter((a) => a.equipment.kind === "light");
  const hours = Math.max(0, ...reaching.map((a) => a.equipment.hours_per_day ?? 0));
  const dli = hours > 0 ? dliFrom(lux, hours) : null;
  // Compared with the lights reaching where it was read (an area's differ from a plant's), not the plant's.
  // A device value has no snapshot of the lights: it is read now, so they haven't changed since.
  const read = { type: pick.targetType as "plant" | "system" | "vessel" | "area", id: pick.targetId };
  const lights = best ? await snapshotLights(tx, read, read.type === "area" ? spot.room : null) : [];
  const was = best ? (((best.data as { lights?: LampState[] }).lights ?? []) as LampState[]) : [];

  return {
    light: {
      lux,
      from: { ...read, name: names.get(`${read.type}:${read.id}`) ?? "" },
      time: pick.time.toISOString(),
      stale,
      range: r.range,
      range_from: r.range_from,
      verdict: !stale && r.range ? verdictFor(lux, r.range) : null,
      dli,
      dli_range: r.dli_range,
      dli_verdict: !stale && dli !== null && r.dli_range ? verdictFor(dli, r.dli_range) : null,
      changed_since: !same(was, lights),
      source: dev ? "device" : "hand",
      ...(dev && { device_name: dev.deviceName }),
    },
  };
}
