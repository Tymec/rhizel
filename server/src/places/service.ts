import { isDeepStrictEqual } from "node:util";
import {
  type Container,
  CREATABLE_TYPES,
  initialStatus,
  type Layout,
  type LeakTestInput,
  layoutFitErrors,
  RESERVOIRLESS_TYPES,
  type SystemLogKind,
  type SystemStatus,
  type SystemType,
  type SystemView,
  siteKeys,
  siteLabel,
  type UseLine,
  WATER_RISK_LEVELS,
  type WaterRisk,
  waterRisk,
} from "@rhizel/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasPatch, assertAliases } from "../aliases.js";
import { ensureTemplateRules } from "../care/rules.js";
import { clockNow } from "../clock.js";
import type { Db, Executor, Tx } from "../db/client.js";
import { commissioning, location, rack, reservoir, site, system, systemLog } from "../db/schema.js";
import { ConflictError, invalid, NotFoundError } from "../errors.js";
import { pruneServesOf } from "../gear/equipment.js";
import { gearOf, reachChanged } from "../gear/reach.js";
import { usesData, writeUses } from "../gear/uses.js";
import { areaNames, areaWords, assertAreaIn, lockTargetArea } from "./areas.js";
import { OCCUPANCY_MESSAGES, occupiedSites, systemPlantCount } from "./occupancy.js";

type SystemRow = typeof system.$inferSelect;

const MESSAGES = {
  notCreatable: "This system type becomes available with circulating systems (M7)",
  activeOverride: "Systems with pumps or automatic filling come with circulating systems (M7)",
  onlyRaise: "The water-risk level can only be raised",
  noneOverride: "Clear the override instead of setting it to none",
  noLeakTest: "This system has no leak test",
  retiredLeakTest: "Retired systems have no leak test",
  ownAlarm: "Confirm the battery water alarm is in place",
  leakTestFuture: "The leak test can't have passed in the future",
  leakTestBeforeSystem: "The leak test can't have passed before the system was added",
  gridNeedsRect: "Grid layouts need a rectangular container",
  rackOtherRoom: "The rack is in another room",
  unknownRoom: "Unknown room",
  unknownRack: "Unknown rack",
} as const;

const rank = (r: WaterRisk) => WATER_RISK_LEVELS.indexOf(r);

/** Deep equality that ignores key order (jsonb reorders keys). */
const sameJson = (a: unknown, b: unknown) =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)));

export const effectiveRisk = (row: Pick<SystemRow, "type" | "container" | "waterRiskOverride">): WaterRisk =>
  waterRisk(
    row.type as SystemType,
    (row.container as Container | null) ?? undefined,
    row.waterRiskOverride as WaterRisk | null,
  );

function assertFits(container: Container | null | undefined, layout: Layout): void {
  if (layout.type === "single") return;
  if (!container) throw invalid(MESSAGES.gridNeedsRect, [MESSAGES.gridNeedsRect]);
  const errors = layoutFitErrors(container, layout);
  if (errors.length > 0) throw invalid(errors[0]!, errors);
}

async function assertPlacement(tx: Executor, locationId: string, rackId: string | null | undefined): Promise<void> {
  const [loc] = await tx.select({ id: location.id }).from(location).where(eq(location.id, locationId));
  if (!loc) throw invalid(MESSAGES.unknownRoom);
  if (!rackId) return;
  const [r] = await tx.select({ locationId: rack.locationId }).from(rack).where(eq(rack.id, rackId));
  if (!r) throw invalid(MESSAGES.unknownRack);
  if (r.locationId !== locationId) throw invalid(MESSAGES.rackOtherRoom);
}

async function log(tx: Executor, systemId: string, kind: SystemLogKind, data: object): Promise<void> {
  await tx.insert(systemLog).values({ systemId, kind, data });
}

async function lockSystem(tx: Tx, id: string): Promise<SystemRow> {
  const [row] = await tx.select().from(system).where(eq(system.id, id)).for("update");
  if (!row) throw new NotFoundError("No such system");
  return row;
}

export async function setStatus(
  tx: Tx,
  row: SystemRow,
  to: SystemStatus,
  extra: Partial<SystemRow> = {},
): Promise<SystemStatus> {
  if (row.status === to) return to;
  await tx
    .update(system)
    .set({ status: to, ...extra })
    .where(eq(system.id, row.id));
  await log(tx, row.id, "status_changed", { from: row.status, to });
  return to;
}

// ---------------------------------------------------------------------------------------------- views

/** Builds SystemViews in a fixed number of queries, in the order of `rows`. */
export async function toViews(db: Executor, rows: SystemRow[]): Promise<SystemView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [names, reservoirs, sites, tests] = await Promise.all([
    areaNames(
      db,
      rows.map((r) => r.areaId),
    ),
    db.select().from(reservoir).where(inArray(reservoir.systemId, ids)),
    db.select().from(site).where(inArray(site.systemId, ids)).orderBy(asc(site.createdAt), asc(site.siteKey)),
    db
      .selectDistinctOn([commissioning.systemId], {
        systemId: commissioning.systemId,
        passedAt: commissioning.passedAt,
        note: commissioning.note,
        // Compared in SQL: JS Dates would drop the microseconds.
        stale: sql<boolean>`coalesce(${commissioning.passedAt} < (
          select max(l.time) from ${systemLog} l
          where l.system_id = ${commissioning.systemId}
            and (l.kind = 'container_changed' or (l.kind = 'status_changed' and l.data->>'to' = 'commissioning'))
        ), false)`,
      })
      .from(commissioning)
      .where(and(eq(commissioning.kind, "leak_test"), inArray(commissioning.systemId, ids)))
      .orderBy(commissioning.systemId, desc(commissioning.passedAt)),
  ]);

  const gear = await gearOf(
    db,
    rows.map((r) => ({ type: "system" as const, id: r.id })),
  );

  return rows.map((row) => {
    const res = reservoirs.find((r) => r.systemId === row.id);
    const test = tests.find((x) => x.systemId === row.id);
    return {
      id: row.id,
      aliases: row.aliases,
      heated: gear.get(`system:${row.id}`)?.heated ?? null,
      gear: gear.get(`system:${row.id}`)?.gear ?? [],
      location_id: row.locationId,
      rack_id: row.rackId,
      area_id: row.areaId,
      area_name: row.areaId ? (names.get(row.areaId) ?? null) : null,
      type: row.type as SystemType,
      name: row.name,
      status: row.status as SystemStatus,
      container: (row.container as Container | null) ?? null,
      layout: row.layout as Layout,
      water_risk_override: row.waterRiskOverride as WaterRisk | null,
      is_test: row.isTest,
      notes: row.notes,
      retired_at: row.retiredAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      water_risk: effectiveRisk(row),
      reservoir: res ? { id: res.id, volume_l: res.volumeL } : null,
      sites: sites
        .filter((s) => s.systemId === row.id)
        .map((s) => ({ id: s.id, site_key: s.siteKey, status: s.status as "active" | "removed" })),
      leak_test: test ? { passed_at: test.passedAt.toISOString(), note: test.note, stale: test.stale } : null,
    };
  });
}

export async function getSystemView(db: Executor, id: string): Promise<SystemView> {
  const [row] = await db.select().from(system).where(eq(system.id, id));
  if (!row) throw new NotFoundError("No such system");
  return (await toViews(db, [row]))[0]!;
}

// ---------------------------------------------------------------------------------------------- commands

export type CreateSystem = {
  location_id: string;
  rack_id?: string | null;
  area_id?: string | null;
  type: SystemType;
  name: string;
  container?: Container;
  layout: Layout;
  notes?: string;
  uses?: UseLine[];
  aliases?: string[];
};

export async function createSystem(db: Db, input: CreateSystem): Promise<SystemView> {
  return db.transaction(async (tx) => getSystemView(tx, await insertSystem(tx, input, { rules: true })));
}

/**
 * Makes a system inside the caller's transaction and returns its id. `rules: false` leaves out the template care
 * rules, for a caller that puts a plant in first (a soil pot's watering interval comes from its plant's species).
 */
export async function insertSystem(tx: Tx, input: CreateSystem, opts: { rules: boolean }): Promise<string> {
  if (!(CREATABLE_TYPES as readonly SystemType[]).includes(input.type)) throw invalid(MESSAGES.notCreatable);
  assertFits(input.container, input.layout);

  const inArea = input.area_id ? await lockTargetArea(tx, input.area_id) : null;
  await assertPlacement(tx, input.location_id, input.rack_id);
  assertAreaIn(inArea, input.location_id);
  const [row] = await tx
    .insert(system)
    .values({
      locationId: input.location_id,
      rackId: input.rack_id ?? null,
      areaId: inArea?.id ?? null,
      type: input.type,
      name: input.name,
      aliases: assertAliases(input.name, input.aliases),
      status: initialStatus(waterRisk(input.type, input.container)),
      container: input.container ?? null,
      layout: input.layout,
      notes: input.notes ?? null,
    })
    .returning();

  let reservoirId: string | null = null;
  if (!RESERVOIRLESS_TYPES.includes(input.type)) {
    const [res] = await tx
      .insert(reservoir)
      .values({ systemId: row!.id, name: input.name, volumeL: input.container?.volume_l ?? null })
      .returning({ id: reservoir.id });
    reservoirId = res!.id;
  }
  await tx.insert(site).values(siteKeys(input.layout).map((siteKey) => ({ systemId: row!.id, reservoirId, siteKey })));
  if (opts.rules) await ensureTemplateRules(tx, { type: "system", id: row!.id });
  const uses = await writeUses(tx, input.uses ?? [], {
    time: clockNow(),
    target: { type: "system", id: row!.id },
    context: "setup",
  });
  await record(tx, {
    action: "system.create",
    target: { type: "system", id: row!.id, label: row!.name },
    placeId: row!.locationId,
    data: {
      type: input.type,
      rack_id: row!.rackId,
      ...(row!.areaId && { area_id: row!.areaId }),
      status: row!.status,
      ...usesData(uses),
    },
  });
  if (row!.areaId) await reachChanged(tx, { systems: [row!.id] });
  return row!.id;
}

export type PatchSystem = {
  name?: string;
  notes?: string | null;
  rack_id?: string | null;
  location_id?: string;
  area_id?: string | null;
  container?: Container;
  water_risk_override?: WaterRisk | null;
  is_test?: boolean;
  aliases?: string[];
};

/** A simulated node bound to this system (or its reservoir) now. */
async function hasSimulatedNode(tx: Executor, systemId: string): Promise<boolean> {
  const rows = (await tx.execute(sql`
    SELECT 1 FROM binding b JOIN node n ON n.id = b.node_id AND n.simulated
    WHERE b.valid_to IS NULL AND ((b.target_type = 'system' AND b.target_id = ${systemId})
      OR (b.target_type = 'reservoir' AND b.target_id IN (SELECT id FROM reservoir WHERE system_id = ${systemId})))
    LIMIT 1`)) as unknown as unknown[];
  return rows.length > 0;
}

export async function patchSystem(db: Db, id: string, patch: PatchSystem): Promise<SystemView> {
  return db.transaction(async (tx) => {
    const inArea = patch.area_id ? await lockTargetArea(tx, patch.area_id) : null;
    const row = await lockSystem(tx, id);
    const type = row.type as SystemType;

    const locationId = patch.location_id ?? row.locationId;
    const rackId = patch.rack_id !== undefined ? patch.rack_id : row.rackId;
    if (patch.location_id !== undefined || patch.rack_id !== undefined) await assertPlacement(tx, locationId, rackId);
    // A new room clears the area unless one in that room is given.
    const areaId = patch.area_id !== undefined ? patch.area_id : locationId !== row.locationId ? null : row.areaId;
    assertAreaIn(inArea, locationId);

    const oldContainer = (row.container as Container | null) ?? null;
    const container = patch.container ?? oldContainer;
    const containerChanged = patch.container !== undefined && !sameJson(patch.container, oldContainer);
    if (containerChanged) assertFits(container, row.layout as Layout);

    const oldOverride = row.waterRiskOverride as WaterRisk | null;
    const override = patch.water_risk_override !== undefined ? patch.water_risk_override : oldOverride;
    if (patch.water_risk_override !== undefined && patch.water_risk_override !== null) {
      const computed = waterRisk(type, container ?? undefined);
      if (patch.water_risk_override === "active") throw invalid(MESSAGES.activeOverride);
      if (rank(patch.water_risk_override) < rank(computed)) throw invalid(MESSAGES.onlyRaise);
      if (patch.water_risk_override === "none") throw invalid(MESSAGES.noneOverride);
    }
    const overrideChanged = override !== oldOverride;

    const name = patch.name ?? row.name;
    const aliases = aliasPatch(row.aliases, patch.aliases, name);
    const notes = patch.notes !== undefined ? patch.notes : row.notes;
    const isTest = patch.is_test ?? row.isTest;
    if (row.isTest && !isTest && (await hasSimulatedNode(tx, id)))
      throw new ConflictError("Detach the simulated node first");
    await tx
      .update(system)
      // Room and area in one statement: the composite key would refuse them one at a time.
      .set({ name, aliases, notes, locationId, rackId, areaId, container, waterRiskOverride: override, isTest })
      .where(eq(system.id, id));
    if (locationId !== row.locationId) await pruneServesOf(tx, "system", [id], locationId);
    if (areaId !== row.areaId) await reachChanged(tx, { systems: [id], areas: [row.areaId] });

    if (containerChanged) {
      // v1 systems have at most one container, so the reservoir follows it.
      await tx
        .update(reservoir)
        .set({ volumeL: container?.volume_l ?? null })
        .where(eq(reservoir.systemId, id));
      await log(tx, id, "container_changed", { from: oldContainer, to: container });
    }
    if (overrideChanged) await log(tx, id, "override_changed", { from: oldOverride, to: override });
    // A higher water-risk level brings its template rules (WS-DET-09 tray checks).
    if (containerChanged || overrideChanged) await ensureTemplateRules(tx, { type: "system", id });

    let status = row.status;
    if (containerChanged || overrideChanged) {
      const before = effectiveRisk(row);
      const after = waterRisk(type, container ?? undefined, override);
      if (row.status === "active" && rank(after) > rank(before)) {
        status = await setStatus(tx, row, "commissioning"); // a wet test is needed (06 WS-VER-01)
      } else if (row.status === "commissioning" && after === "none") {
        status = await setStatus(tx, row, "active"); // `none` needs no wet test
      }
    }
    const diff = changes(
      {
        name: row.name,
        aliases: row.aliases,
        notes: row.notes,
        location_id: row.locationId,
        rack_id: row.rackId,
        area_id: row.areaId,
        container: oldContainer,
        water_risk_override: oldOverride,
        status: row.status,
        is_test: row.isTest,
      },
      {
        name,
        aliases,
        notes,
        location_id: locationId,
        rack_id: rackId,
        area_id: areaId,
        container,
        water_risk_override: override,
        status,
        is_test: isTest,
      },
      [
        "name",
        "aliases",
        "notes",
        "location_id",
        "rack_id",
        "area_id",
        "container",
        "water_risk_override",
        "status",
        "is_test",
      ],
    );
    if (diff)
      await record(tx, {
        action: "system.update",
        target: { type: "system", id, label: name },
        placeId: locationId,
        data: { changes: diff, ...(diff.area_id && { areas: await areaWords(tx, row.areaId, areaId) }) },
      });
    return getSystemView(tx, id);
  });
}

export async function changeLayout(db: Db, id: string, layout: Layout): Promise<SystemView> {
  return db.transaction(async (tx) => {
    const row = await lockSystem(tx, id);
    assertFits(row.container as Container | null, layout);
    if (sameJson(layout, row.layout)) return getSystemView(tx, id);

    const active = await tx
      .select()
      .from(site)
      .where(and(eq(site.systemId, id), eq(site.status, "active")));
    const wanted = siteKeys(layout);
    const removedSites = active.filter((s) => !wanted.includes(s.siteKey));
    const removed = removedSites.map((s) => s.siteKey);
    const added = wanted.filter((k) => !active.some((s) => s.siteKey === k));

    const occupied = await occupiedSites(
      tx,
      removedSites.map((s) => s.id),
    );
    if (occupied.length > 0)
      throw new ConflictError(
        OCCUPANCY_MESSAGES.moveOff(occupied.map((s) => siteLabel(row.layout as Layout, s.site_key) || s.site_key)),
      );

    if (removed.length > 0) {
      await tx
        .update(site)
        .set({ status: "removed", removedAt: clockNow() })
        .where(and(eq(site.systemId, id), eq(site.status, "active"), inArray(site.siteKey, removed)));
    }
    if (added.length > 0) {
      const [res] = await tx.select({ id: reservoir.id }).from(reservoir).where(eq(reservoir.systemId, id));
      await tx.insert(site).values(added.map((siteKey) => ({ systemId: id, reservoirId: res?.id ?? null, siteKey })));
    }
    await tx.update(system).set({ layout }).where(eq(system.id, id));
    await log(tx, id, "layout_changed", { removed, added });
    await record(tx, {
      action: "system.layout",
      target: { type: "system", id, label: row.name },
      placeId: row.locationId,
      data: { changes: { layout: [row.layout, layout] }, removed, added },
    });
    return getSystemView(tx, id);
  });
}

/** How the grower confirmed a leak test given through an assistant (MB design §6.6). */
export type LeakTestConfirmation = {
  /** Structured audit of the confirmation (method, answers or the grower's quoted words). */
  confirmation?: Record<string, unknown>;
  /** One line the Activity page shows. */
  confirmed?: string;
  now?: Date;
};

/** A pass can't be in the future (a minute of clock slack) or from before the system existed. */
const PASS_SLACK_MS = 60_000;

/** A leak test can't end in the future (beyond a minute of clock drift) or before its system existed. */
export function assertPassTime(createdAt: Date, passedAt: string | undefined, now = clockNow()): void {
  if (!passedAt) return;
  const passed = new Date(passedAt).getTime();
  if (passed > now.getTime() + PASS_SLACK_MS) throw invalid(MESSAGES.leakTestFuture);
  if (passed < createdAt.getTime()) throw invalid(MESSAGES.leakTestBeforeSystem);
}

export async function recordLeakTest(
  db: Db,
  id: string,
  input: LeakTestInput,
  opts: LeakTestConfirmation = {},
): Promise<SystemView> {
  return db.transaction(async (tx) => {
    const row = await lockSystem(tx, id);
    if (row.status === "retired") throw invalid(MESSAGES.retiredLeakTest);
    // v1: only `static` has a wet test; `active` also needs the T2 worksheet, which comes with M7.
    if (effectiveRisk(row) !== "static") throw invalid(MESSAGES.noLeakTest);
    if (!row.rackId && input.own_alarm !== true) throw invalid(MESSAGES.ownAlarm);
    assertPassTime(row.createdAt, input.passed_at, opts.now);

    const ownAlarm = input.own_alarm ?? false;
    const [test] = await tx
      .insert(commissioning)
      .values({
        systemId: id,
        kind: "leak_test",
        // Database time by default, so staleness compares like with like.
        passedAt: input.passed_at ? new Date(input.passed_at) : clockNow(),
        note: input.note ?? null,
        data: { own_alarm: ownAlarm },
      })
      .returning({ passedAt: commissioning.passedAt });
    await log(tx, id, "leak_test", {
      passed_at: test!.passedAt.toISOString(),
      own_alarm: ownAlarm,
      note: input.note ?? null,
    });
    if (row.status === "commissioning") await setStatus(tx, row, "active");
    await record(tx, {
      action: "system.leak_test",
      target: { type: "system", id, label: row.name },
      placeId: row.locationId,
      data: {
        passed_at: test!.passedAt.toISOString(),
        own_alarm: ownAlarm,
        note: input.note ?? null,
        ...(row.status === "commissioning" && { changes: { status: ["commissioning", "active"] } }),
        ...(opts.confirmation && { confirmation: opts.confirmation }),
        ...(opts.confirmed && { confirmed: opts.confirmed }),
      },
    });
    return getSystemView(tx, id);
  });
}

export async function retireSystem(db: Db, id: string): Promise<SystemView> {
  return db.transaction(async (tx) => {
    const row = await lockSystem(tx, id);
    if (row.status !== "retired" && (await systemPlantCount(tx, id)) > 0)
      throw new ConflictError(OCCUPANCY_MESSAGES.systemHasPlants);
    if (row.status !== "retired") {
      await setStatus(tx, row, "retired", { retiredAt: clockNow() });
      // It keeps its area, but drops out of what lights on that area reach.
      await reachChanged(tx, { systems: [id] });
      await record(tx, {
        action: "system.retire",
        target: { type: "system", id, label: row.name },
        placeId: row.locationId,
        data: { changes: { status: [row.status, "retired"] } },
      });
    }
    return getSystemView(tx, id);
  });
}
