import {
  EXT_MESSAGES,
  EXT_METRIC_INFO,
  type ExtDeviceInput,
  ExtDeviceInputSchema,
  type ExtDevicePatch,
  type ExtDeviceView,
  type ExtMetric,
  type ExtReadingInput,
  ExtReadingInputSchema,
  type ExtReadingView,
  type ExtTargetType,
  underPrefix,
  validateExtTopic,
} from "@rhizel/shared";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { aliasChanges, aliasPatch, assertAliases } from "../aliases.js";
import { clockNow } from "../clock.js";
import type { Db, Executor } from "../db/client.js";
import { extDevice, extLogin, extMapping } from "../db/schema.js";
import { ConflictError, HttpError, invalid, isUniqueViolation, NotFoundError } from "../errors.js";
import type { EventBus } from "../events/bus.js";
import { deviceStatus, mappingFresh } from "./status.js";

export const DEVICE_MESSAGES = {
  noDevice: "No such external device",
  topicTaken: "Another device already reads this topic",
  noTarget: "That place or equipment doesn't exist any more",
  tool: "A tool has no plug or probe to read",
  sameReading: "Each reading once: this path and metric are already read",
  noReading: "That reading isn't on this device",
};

type DeviceRow = typeof extDevice.$inferSelect;
type MappingRow = typeof extMapping.$inferSelect;

const deviceRef = (d: { id: string; name: string }) => ({ type: "external_device", id: d.id, label: d.name });

const TARGET_TABLE: Record<ExtTargetType, string> = {
  area: "area",
  system: "system",
  vessel: "vessel",
  plant: "plant",
  equipment: "equipment",
};

/**
 * The place or equipment a reading goes on, share-locked so it can't be deleted under the write (a delete waits
 * for this commit and then unplaces the reading). 400 when it is gone or is a tool.
 */
async function lockTarget(tx: Executor, type: ExtTargetType, id: string): Promise<void> {
  const kind = type === "equipment" ? sql`, kind` : sql``;
  const rows = (await tx.execute(
    sql`SELECT id${kind} FROM ${sql.identifier(TARGET_TABLE[type])} WHERE id = ${id}::uuid FOR KEY SHARE`,
  )) as unknown as { id: string; kind?: string }[];
  if (!rows[0]) throw new HttpError(400, "invalid_input", DEVICE_MESSAGES.noTarget);
  if (rows[0].kind === "tool") throw new HttpError(400, "invalid_input", DEVICE_MESSAGES.tool);
}

/** Names of the places and equipment readings are on, one query per type. */
async function targetNames(db: Executor, maps: MappingRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const byType = new Map<string, string[]>();
  for (const m of maps)
    if (m.targetType && m.targetId) byType.set(m.targetType, [...(byType.get(m.targetType) ?? []), m.targetId]);
  for (const [type, ids] of byType) {
    if (!(type in TARGET_TABLE)) continue;
    const rows = (await db.execute(
      sql`SELECT id, name FROM ${sql.identifier(TARGET_TABLE[type as ExtTargetType])} WHERE id IN (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    )) as unknown as { id: string; name: string }[];
    for (const r of rows) out.set(`${type}:${r.id}`, r.name);
  }
  return out;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function readingView(m: MappingRow, d: DeviceRow, names: Map<string, string>, now: Date): ExtReadingView {
  const metric = m.metric as ExtMetric;
  return {
    id: m.id,
    path: m.path,
    metric,
    unit: EXT_METRIC_INFO[metric].unit,
    target_type: m.targetType as ExtTargetType | null,
    target_id: m.targetId,
    target_name: m.targetType && m.targetId ? (names.get(`${m.targetType}:${m.targetId}`) ?? null) : null,
    scale: m.scale,
    offset: m.offset,
    alert_min: m.alertMin,
    alert_max: m.alertMax,
    last_value: m.lastValue,
    last_at: iso(m.lastAt),
    fresh: d.enabled && mappingFresh(m, d.staleAfterS, now),
  };
}

/** Devices as the settings page and the assistant see them, by name. `ids`: only these. */
export async function deviceViews(db: Executor, ids?: string[], now = clockNow()): Promise<ExtDeviceView[]> {
  if (ids && ids.length === 0) return [];
  const devices = await db
    .select()
    .from(extDevice)
    .where(ids ? inArray(extDevice.id, ids) : undefined)
    .orderBy(asc(extDevice.name), asc(extDevice.id));
  if (!devices.length) return [];
  const maps = await db
    .select()
    .from(extMapping)
    .where(
      inArray(
        extMapping.deviceId,
        devices.map((d) => d.id),
      ),
    )
    .orderBy(asc(extMapping.createdAt), asc(extMapping.id));
  const names = await targetNames(db, maps);
  const prefixes = (await db.select({ p: extLogin.prefixes }).from(extLogin)).flatMap((l) => l.p);
  return devices.map((d) => ({
    id: d.id,
    name: d.name,
    aliases: d.aliases,
    topic: d.topic,
    enabled: d.enabled,
    stale_after_s: d.staleAfterS,
    on_words: d.onWords,
    off_words: d.offWords,
    status: deviceStatus(d, now),
    last_at: iso(d.lastAt),
    bad_count: d.badCount,
    last_error: d.lastError,
    last_error_at: iso(d.lastErrorAt),
    under_login: underPrefix(d.topic, prefixes),
    readings: maps.filter((m) => m.deviceId === d.id).map((m) => readingView(m, d, names, now)),
    created_at: d.createdAt.toISOString(),
    updated_at: d.updatedAt.toISOString(),
  }));
}

export async function getDevice(db: Executor, id: string): Promise<ExtDeviceView> {
  const [v] = await deviceViews(db, [id]);
  if (!v) throw new NotFoundError(DEVICE_MESSAGES.noDevice);
  return v;
}

/** The topic rules once more (every write path: API, MCP, restore through the table's CHECK). */
function assertTopic(topic: string): void {
  const e = validateExtTopic(topic);
  if (e) throw new HttpError(400, "invalid_input", EXT_MESSAGES.topic[e]);
}

async function assertTopicFree(tx: Executor, topic: string, self: string | null): Promise<void> {
  const [r] = await tx.select({ id: extDevice.id }).from(extDevice).where(eq(extDevice.topic, topic));
  if (r && r.id !== self) throw new ConflictError(DEVICE_MESSAGES.topicTaken);
}

type Reading = ReturnType<typeof ExtReadingInputSchema.parse>;

/** Readings checked as a list: each placed one on a target that exists (locked), each path and metric once. */
async function checkReadings(tx: Executor, list: ExtReadingInput[]): Promise<Reading[]> {
  const out = list.map((r) => {
    const p = ExtReadingInputSchema.safeParse(r);
    if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Check the reading");
    return p.data;
  });
  const seen = new Set<string>();
  for (const r of out) {
    const k = `${r.path}\u0000${r.metric}`;
    if (seen.has(k)) throw invalid(DEVICE_MESSAGES.sameReading);
    seen.add(k);
  }
  // In a fixed order, so two saves never wait on each other's locks.
  const targets = [
    ...new Map(
      out.filter((r) => r.target_type && r.target_id).map((r) => [`${r.target_type}:${r.target_id}`, r]),
    ).values(),
  ].sort((a, b) => `${a.target_type}:${a.target_id}`.localeCompare(`${b.target_type}:${b.target_id}`));
  for (const r of targets) await lockTarget(tx, r.target_type!, r.target_id!);
  for (const r of out)
    if (r.metric === "soil_moisture" && r.target_type && r.target_id)
      await assertSoilPot(tx, r.target_type, r.target_id);
  return out;
}

/** Soil moisture goes on a soil pot, or a plant potted in one now (it then decides the pot's watering). */
async function assertSoilPot(tx: Executor, type: ExtTargetType, id: string): Promise<void> {
  const rows = (await tx.execute(
    type === "system"
      ? sql`SELECT 1 FROM system WHERE id = ${id}::uuid AND type = 'soil_pot'`
      : sql`SELECT 1 FROM placement p JOIN site st ON st.id = p.site_id
            JOIN system s ON s.id = st.system_id AND s.type = 'soil_pot'
            WHERE p.plant_id = ${id}::uuid AND p.valid_to IS NULL`,
  )) as unknown as unknown[];
  if (rows.length === 0) throw new HttpError(400, "invalid_input", EXT_MESSAGES.notSoilPot);
}

const mappingValues = (r: Reading) => ({
  path: r.path,
  metric: r.metric,
  targetType: r.target_type,
  targetId: r.target_id,
  scale: r.scale,
  offset: r.offset,
  alertMin: r.alert_min,
  alertMax: r.alert_max,
});

/** What the activity line says about the readings: how many, and their metrics. */
const readingsSummary = (list: { metric: string }[]) => ({ readings: list.length, metrics: list.map((r) => r.metric) });

/** A new device. The ingest subscribes once `onChange` has run (after the commit). */
export async function createDevice(db: Db, input: ExtDeviceInput, bus?: EventBus): Promise<ExtDeviceView> {
  const p = ExtDeviceInputSchema.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Check the device");
  const d = p.data;
  assertTopic(d.topic);
  const id = await db.transaction(async (tx) => {
    await assertTopicFree(tx, d.topic, null);
    const readings = await checkReadings(tx, d.readings);
    const [row] = await tx
      .insert(extDevice)
      .values({
        name: d.name,
        aliases: assertAliases(d.name, d.aliases),
        topic: d.topic,
        enabled: d.enabled,
        staleAfterS: d.stale_after_s,
        onWords: d.on_words,
        offWords: d.off_words,
      })
      .onConflictDoNothing({ target: extDevice.topic })
      .returning();
    if (!row) throw new ConflictError(DEVICE_MESSAGES.topicTaken);
    if (readings.length)
      await tx.insert(extMapping).values(readings.map((r) => ({ deviceId: row.id, ...mappingValues(r) })));
    await record(tx, {
      action: "external_device.create",
      target: deviceRef(row),
      data: { topic: row.topic, ...readingsSummary(readings) },
    });
    return row.id;
  });
  bus?.emit({ type: "external_device", deviceId: id });
  return getDevice(db, id);
}

/** What a patch would remove: the readings now on the device that its list leaves out. */
export async function readingsRemovedBy(db: Executor, id: string, patch: ExtDevicePatch): Promise<MappingRow[]> {
  if (!patch.readings) return [];
  const keep = new Set(patch.readings.map((r) => r.id).filter((x): x is string => !!x));
  return (await db.select().from(extMapping).where(eq(extMapping.deviceId, id))).filter((m) => !keep.has(m.id));
}

/**
 * Changes a device. `readings`, when given, is the whole list: an entry with an id updates that reading, one
 * without adds, and a reading left out is removed (its past values stay on their place).
 */
export async function updateDevice(db: Db, id: string, patch: ExtDevicePatch, bus?: EventBus): Promise<ExtDeviceView> {
  if (patch.topic !== undefined) assertTopic(patch.topic);
  await db
    .transaction(async (tx) => {
      const [old] = await tx.select().from(extDevice).where(eq(extDevice.id, id)).for("update");
      if (!old) throw new NotFoundError(DEVICE_MESSAGES.noDevice);
      if (patch.topic !== undefined && patch.topic !== old.topic) await assertTopicFree(tx, patch.topic, id);
      const name = patch.name ?? old.name;
      const [row] = await tx
        .update(extDevice)
        .set({
          name,
          aliases: aliasPatch(old.aliases, patch.aliases, name),
          ...(patch.topic !== undefined && { topic: patch.topic }),
          ...(patch.enabled !== undefined && { enabled: patch.enabled }),
          ...(patch.stale_after_s !== undefined && { staleAfterS: patch.stale_after_s }),
          ...(patch.on_words !== undefined && { onWords: patch.on_words }),
          ...(patch.off_words !== undefined && { offWords: patch.off_words }),
          // A new topic is a new source: what was heard on the old one no longer describes it.
          ...(patch.topic !== undefined &&
            patch.topic !== old.topic && { lastPayload: null, lastAt: null, badCount: 0, lastError: null }),
          updatedAt: clockNow(),
        })
        .where(eq(extDevice.id, id))
        .returning();
      const diff = {
        ...changes(old, row!, ["name", "topic", "enabled", "staleAfterS", "onWords", "offWords"]),
        ...aliasChanges(old.aliases, row!.aliases),
      };
      let readingsDiff: Record<string, number> | null = null;
      if (patch.readings) {
        const readings = await checkReadings(tx, patch.readings);
        const now = await tx.select().from(extMapping).where(eq(extMapping.deviceId, id)).for("update");
        const mine = new Set(now.map((m) => m.id));
        for (const r of readings) if (r.id && !mine.has(r.id)) throw invalid(DEVICE_MESSAGES.noReading);
        const keep = readings.map((r) => r.id).filter((x): x is string => !!x);
        const removed = now.filter((m) => !keep.includes(m.id));
        if (removed.length)
          await tx.delete(extMapping).where(
            inArray(
              extMapping.id,
              removed.map((m) => m.id),
            ),
          );
        // Two readings swapping paths (or metrics) would meet the (device, path, metric) key half way: the ones that
        // change step aside to a placeholder path first (never a real path: those can't start with "#").
        const moving = readings.filter((r) => {
          const before = r.id ? now.find((m) => m.id === r.id) : undefined;
          return before && (before.path !== r.path || before.metric !== r.metric);
        });
        for (const r of moving)
          await tx
            .update(extMapping)
            .set({ path: `#moving:${r.id}` })
            .where(eq(extMapping.id, r.id!));
        let changed = 0;
        for (const r of readings.filter((x) => x.id)) {
          const before = now.find((m) => m.id === r.id)!;
          const moved = before.targetType !== r.target_type || before.targetId !== r.target_id;
          const metricChanged = before.metric !== r.metric || before.path !== r.path;
          const [after] = await tx
            .update(extMapping)
            .set({
              ...mappingValues(r),
              // Its newest value described the old place (or metric): the next one starts it again.
              ...((moved || metricChanged) && { lastValue: null, lastAt: null }),
            })
            .where(eq(extMapping.id, r.id!))
            .returning();
          if (
            changes(before, after!, [
              "path",
              "metric",
              "targetType",
              "targetId",
              "scale",
              "offset",
              "alertMin",
              "alertMax",
            ])
          )
            changed++;
        }
        const added = readings.filter((x) => !x.id);
        if (added.length) await tx.insert(extMapping).values(added.map((r) => ({ deviceId: id, ...mappingValues(r) })));
        if (added.length || removed.length || changed)
          readingsDiff = { added: added.length, removed: removed.length, changed };
      }
      if (Object.keys(diff).length || readingsDiff)
        await record(tx, {
          action: "external_device.update",
          target: deviceRef(row!),
          data: { ...(Object.keys(diff).length && { changes: diff }), ...(readingsDiff && { readings: readingsDiff }) },
        });
    })
    .catch((err: unknown) => {
      // Two requests racing past the checks above.
      if (isUniqueViolation(err, "ext_mapping_device_path_metric_uq")) throw invalid(DEVICE_MESSAGES.sameReading);
      if (isUniqueViolation(err, "ext_device_topic_unique")) throw new ConflictError(DEVICE_MESSAGES.topicTaken);
      throw err;
    });
  bus?.emit({ type: "external_device", deviceId: id });
  return getDevice(db, id);
}

/** Removes a device and its readings; the values stay with the places they describe (their history). */
export async function deleteDevice(db: Db, id: string, bus?: EventBus): Promise<{ id: string; name: string }> {
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(extDevice).where(eq(extDevice.id, id)).for("update");
    if (!row) throw new NotFoundError(DEVICE_MESSAGES.noDevice);
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(extMapping).where(eq(extMapping.deviceId, id));
    await tx.delete(extDevice).where(eq(extDevice.id, id));
    await record(tx, {
      action: "external_device.delete",
      target: deviceRef(row),
      data: { topic: row.topic, readings: n?.n ?? 0 },
    });
    return { id: row.id, name: row.name };
  });
  bus?.emit({ type: "external_device", deviceId: id });
  return out;
}
