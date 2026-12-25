import {
  ACTOR_TYPES,
  ALERT_KINDS,
  ALERT_SCOPES,
  ALIAS_MAX,
  AREA_KINDS,
  BATCH_STATUSES,
  BINDING_TARGET_TYPES,
  CAMERA_LOGIN_KINDS,
  CARE_KINDS,
  CARE_SCOPES,
  type CalibrationPointView,
  COMMISSIONING_KINDS,
  DEFAULT_TOPICS,
  ENV_METRICS,
  ENV_TARGETS,
  EQUIPMENT_KINDS,
  EQUIPMENT_POWER,
  EQUIPMENT_STATUSES,
  EXT_LIMIT_METRICS,
  EXT_METRIC_INFO,
  EXT_METRICS,
  EXT_TARGET_TYPES,
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUSES,
  type FeedbackContext,
  GUIDE_TARGETS,
  HEALTH_KINDS,
  HEALTH_SEVERITIES,
  LINK_TYPES,
  NODE_CONN,
  NODE_STATUSES,
  type NodeLightConfig,
  PACKET_COUNT_KINDS,
  PASSIVE_POT_TYPES,
  PHOTO_OWNER_TYPES,
  PLANT_ORIGINS,
  PLANT_STATUSES,
  PLANT_TRACKING,
  POT_BUTTONS,
  type Ports,
  PRODUCT_ROLES,
  PRODUCT_UNITS,
  READING_METRICS,
  RECOVERY_REASONS,
  SAFETY_TEST_RESULTS,
  type SafetyPayload,
  SCOPE_TARGETS,
  SERVE_TARGETS,
  SHARE_TARGETS,
  SITE_STATUSES,
  SPECIES_STAGES,
  SPLIT_MODES,
  SYSTEM_LOG_KINDS,
  SYSTEM_STATUSES,
  SYSTEM_TYPES,
  TARGET_METRICS,
  type Trigger,
  UPKEEP_SCOPES,
  USE_CONTEXTS,
  USE_TARGETS,
  VESSEL_KINDS,
  VESSEL_MEDIA,
  VESSEL_STATUSES,
  WAKE_MAX_S,
  WAKE_MIN_S,
  WATER_RISK_LEVELS,
  WISH_FORMS,
} from "@rhizel/shared";
import { type SQL, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { clockIsVirtual, clockNow } from "../clock.js";

/** Rows the app writes take the app's clock while the development clock is on (clock.ts); otherwise the database's. */
const appNow = () => (clockIsVirtual() ? clockNow() : sql`now()`);
/** The date part of `appNow`, read in the database session's time zone like `current_date`. */
const appToday = () => (clockIsVirtual() ? sql`(${clockNow().toISOString()}::timestamptz)::date` : sql`current_date`);
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow().$defaultFn(appNow);
const ts = (name: string) => timestamp(name, { withTimezone: true });

/** `col IN ('a','b',…)` for a check constraint. Values are our own constants, never user input. */
const oneOf = (col: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${col} in (${sql.raw(values.map((v) => `'${v.replaceAll("'", "''")}'`).join(", "))})`;

/** Other names a thing is searched by (MZ slice 3). Ten at most, checked here as well as in the API. */
const aliasesCol = () => text("aliases").array().notNull().default(sql`'{}'::text[]`);
const aliasCap = (table: string, t: { aliases: AnyPgColumn }) =>
  check(`${table}_aliases_cap`, sql`cardinality(${t.aliases}) <= ${sql.raw(String(ALIAS_MAX))}`);

export const SPECIES_SOURCES = ["builtin", "user"] as const;

export const location = pgTable(
  "location",
  {
    id: id(),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
    notes: text("notes"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [aliasCap("location", t)],
);

export const rack = pgTable(
  "rack",
  {
    id: id(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => location.id),
    name: text("name").notNull(),
    dimsCm: jsonb("dims_cm"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [aliasCap("rack", t)],
);

/** An optional named spot in a room (a shelf, a windowsill) where systems and vessels stand (MZ). */
export const area = pgTable(
  "area",
  {
    id: id(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => location.id),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("other"),
    sort: integer("sort").notNull().default(0),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("area", t),
    check("area_kind_check", oneOf(t.kind, AREA_KINDS)),
    uniqueIndex("area_location_name_uq").on(t.locationId, sql`lower(${t.name})`),
    // The target of the (area_id, location_id) keys on system and vessel: an item's area is in its room.
    unique("area_id_location_uq").on(t.id, t.locationId),
    index("area_location_sort_idx").on(t.locationId, t.sort),
  ],
);

export const system = pgTable(
  "system",
  {
    id: id(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => location.id),
    rackId: uuid("rack_id").references(() => rack.id),
    /** Null: not in an area. The composite key keeps the area in the system's room. */
    areaId: uuid("area_id"),
    type: text("type").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
    container: jsonb("container"),
    layout: jsonb("layout").notNull(),
    waterRiskOverride: text("water_risk_override"),
    /** Takes simulated nodes (developer mode, M2). */
    isTest: boolean("is_test").notNull().default(false),
    notes: text("notes"),
    retiredAt: ts("retired_at"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("system", t),
    check("system_type_check", oneOf(t.type, SYSTEM_TYPES)),
    check("system_status_check", oneOf(t.status, SYSTEM_STATUSES)),
    check("system_water_risk_override_check", oneOf(t.waterRiskOverride, WATER_RISK_LEVELS)),
    foreignKey({
      name: "system_area_fk",
      columns: [t.areaId, t.locationId],
      foreignColumns: [area.id, area.locationId],
    }),
    index("system_area_idx").on(t.areaId),
  ],
);

export const reservoir = pgTable("reservoir", {
  id: id(),
  systemId: uuid("system_id")
    .notNull()
    .references(() => system.id),
  name: text("name").notNull(),
  volumeL: real("volume_l"),
  createdAt: createdAt(),
});

export const site = pgTable(
  "site",
  {
    id: id(),
    systemId: uuid("system_id")
      .notNull()
      .references(() => system.id),
    reservoirId: uuid("reservoir_id").references(() => reservoir.id),
    siteKey: text("site_key").notNull(),
    status: text("status").notNull().default("active"),
    removedAt: ts("removed_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("site_status_check", oneOf(t.status, SITE_STATUSES)),
    uniqueIndex("site_active_key_unique").on(t.systemId, t.siteKey).where(sql`${t.status} = 'active'`),
  ],
);

export const species = pgTable(
  "species",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    data: jsonb("data").notNull(),
    fileHash: text("file_hash"),
    editedAt: ts("edited_at"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [aliasCap("species", t), check("species_source_check", oneOf(t.source, SPECIES_SOURCES))],
);

export const commissioning = pgTable(
  "commissioning",
  {
    id: id(),
    systemId: uuid("system_id").references(() => system.id),
    nodeId: text("node_id").references((): AnyPgColumn => node.id),
    kind: text("kind").notNull(),
    passedAt: ts("passed_at").notNull(),
    note: text("note"),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [
    check("commissioning_kind_check", oneOf(t.kind, COMMISSIONING_KINDS)),
    check("commissioning_one_owner_check", sql`(${t.systemId} is null) <> (${t.nodeId} is null)`),
  ],
);

export const systemLog = pgTable(
  "system_log",
  {
    id: id(),
    systemId: uuid("system_id")
      .notNull()
      .references(() => system.id),
    time: ts("time").notNull().defaultNow().$defaultFn(appNow),
    kind: text("kind").notNull(),
    data: jsonb("data").notNull(),
  },
  (t) => [
    check("system_log_kind_check", oneOf(t.kind, SYSTEM_LOG_KINDS)),
    index("system_log_system_idx").on(t.systemId, t.time),
  ],
);

// ---------------------------------------------------------------------------------- plants

export const vessel = pgTable(
  "vessel",
  {
    id: id(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => location.id),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    medium: text("medium").notNull(),
    status: text("status").notNull().default("active"),
    /** Null: not in an area. The composite key keeps the area in the vessel's room. */
    areaId: uuid("area_id"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("vessel", t),
    check("vessel_kind_check", oneOf(t.kind, VESSEL_KINDS)),
    check("vessel_medium_check", oneOf(t.medium, VESSEL_MEDIA)),
    check("vessel_status_check", oneOf(t.status, VESSEL_STATUSES)),
    foreignKey({
      name: "vessel_area_fk",
      columns: [t.areaId, t.locationId],
      foreignColumns: [area.id, area.locationId],
    }),
    index("vessel_area_idx").on(t.areaId),
  ],
);

/** A seed packet in the grower's drawer (design: seed stash). */
export const seedPacket = pgTable(
  "seed_packet",
  {
    id: id(),
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    cultivar: text("cultivar"),
    source: text("source"),
    notes: text("notes"),
    packedOn: date("packed_on"),
    boughtOn: date("bought_on"),
    countKind: text("count_kind").notNull(),
    /** Exact: seeds left. Approximate: what it held when added. Unknown: null. */
    count: integer("count"),
    usedUpAt: ts("used_up_at"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("seed_packet", t),
    check("seed_packet_count_kind_check", oneOf(t.countKind, PACKET_COUNT_KINDS)),
    check("seed_packet_count_check", sql`${t.count} IS NULL OR ${t.count} >= 0`),
    check("seed_packet_count_fits_check", sql`(${t.countKind} = 'unknown') = (${t.count} IS NULL)`),
  ],
);

export const seedBatch = pgTable(
  "seed_batch",
  {
    id: id(),
    vesselId: uuid("vessel_id")
      .notNull()
      .references(() => vessel.id),
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    cultivar: text("cultivar"),
    seedSource: text("seed_source"),
    sownAt: date("sown_at").notNull(),
    sownCount: integer("sown_count").notNull(),
    pretreatment: jsonb("pretreatment").notNull().default({}),
    status: text("status").notNull().default("active"),
    givenAway: integer("given_away").notNull().default(0),
    /** The day the first seed came up, when the grower knows it. */
    firstSproutOn: date("first_sprout_on"),
    composted: integer("composted").notNull().default(0),
    /** The packet it was sown from; null for batches sown before packets existed. */
    packetId: uuid("packet_id").references(() => seedPacket.id),
    /** Seeds this batch took from its packet's exact count: all it can ever give back. */
    packetTaken: integer("packet_taken").notNull().default(0),
    /** Linked to its packet after sowing (batches from before packets): only these can be unlinked. */
    packetLinkedLater: boolean("packet_linked_later").notNull().default(false),
    /** When the grower marked the batch done (costs: its seed cost stops being spread). */
    doneAt: ts("done_at"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("seed_batch", t),
    check("seed_batch_sown_count_check", sql`${t.sownCount} > 0`),
    check("seed_batch_status_check", oneOf(t.status, BATCH_STATUSES)),
    check("seed_batch_packet_taken_check", sql`${t.packetTaken} >= 0`),
    index("seed_batch_packet_idx").on(t.packetId),
  ],
);

export const batchCount = pgTable(
  "batch_count",
  {
    id: id(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => seedBatch.id),
    time: ts("time").notNull(),
    sprouted: integer("sprouted").notNull(),
    alive: integer("alive").notNull(),
  },
  (t) => [index("batch_count_batch_idx").on(t.batchId, t.time)],
);

export const plant = pgTable(
  "plant",
  {
    id: id(),
    name: text("name").notNull(),
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    cultivar: text("cultivar"),
    origin: text("origin").notNull(),
    originBatchId: uuid("origin_batch_id").references(() => seedBatch.id),
    parentPlantId: uuid("parent_plant_id").references((): AnyPgColumn => plant.id),
    acquiredAt: date("acquired_at").notNull(),
    status: text("status").notNull().default("alive"),
    endedAt: ts("ended_at"),
    endReason: text("end_reason"),
    careOverrides: jsonb("care_overrides").notNull().default({}),
    tracking: text("tracking").notNull().default("full"),
    /** Only waterings after this count toward a dry-level suggestion; set on accept and on dismiss (MG). */
    drySuggestAfter: ts("dry_suggest_after"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("plant", t),
    check("plant_origin_check", oneOf(t.origin, PLANT_ORIGINS)),
    check("plant_status_check", oneOf(t.status, PLANT_STATUSES)),
    check("plant_tracking_check", oneOf(t.tracking, PLANT_TRACKING)),
    index("plant_origin_batch_idx").on(t.originBatchId),
  ],
);

/** Two typed foreign keys (not target_type + target_id) so the database keeps them valid. */
export const placement = pgTable(
  "placement",
  {
    id: id(),
    plantId: uuid("plant_id")
      .notNull()
      .references(() => plant.id),
    siteId: uuid("site_id").references(() => site.id),
    vesselId: uuid("vessel_id").references(() => vessel.id),
    validFrom: ts("valid_from").notNull(),
    validTo: ts("valid_to"),
  },
  (t) => [
    check("placement_one_target_check", sql`(${t.siteId} is null) <> (${t.vesselId} is null)`),
    uniqueIndex("placement_open_unique").on(t.plantId).where(sql`${t.validTo} is null`),
    index("placement_site_idx").on(t.siteId),
    index("placement_vessel_idx").on(t.vesselId),
  ],
);

export const plantStage = pgTable(
  "plant_stage",
  {
    id: id(),
    plantId: uuid("plant_id")
      .notNull()
      .references(() => plant.id),
    stage: text("stage").notNull(),
    time: ts("time").notNull(),
  },
  (t) => [
    check("plant_stage_stage_check", oneOf(t.stage, SPECIES_STAGES)),
    index("plant_stage_plant_idx").on(t.plantId, t.time),
  ],
);

/** A settling-in period after a repot, division or a new medium (care modifiers design §2). */
export const plantRecovery = pgTable(
  "plant_recovery",
  {
    id: id(),
    plantId: uuid("plant_id")
      .notNull()
      .references(() => plant.id),
    startedAt: ts("started_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    /** Set when the grower ends it early. */
    endedAt: ts("ended_at"),
    reason: text("reason").notNull(),
    /** The repot log that started it: deleting that log removes an unedited period. */
    maintenanceId: uuid("maintenance_id"),
    /** Extended or ended by hand. */
    edited: boolean("edited").notNull().default(false),
    /** The natural end has been written to the activity log. */
    settledLogged: boolean("settled_logged").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    check("plant_recovery_reason_check", oneOf(t.reason, RECOVERY_REASONS)),
    check("plant_recovery_span_check", sql`${t.endsAt} > ${t.startedAt}`),
    index("plant_recovery_plant_idx").on(t.plantId, t.startedAt),
    index("plant_recovery_maintenance_idx").on(t.maintenanceId),
  ],
);

export const harvest = pgTable(
  "harvest",
  {
    id: id(),
    plantId: uuid("plant_id")
      .notNull()
      .references(() => plant.id),
    time: ts("time").notNull(),
    count: integer("count"),
    weightG: real("weight_g"),
    fruitsG: real("fruits_g").array(),
    quality: integer("quality"),
    note: text("note"),
    /** The grower's own value for this harvest, in minor units; overrides the market price. */
    valueMinor: bigint("value_minor", { mode: "number" }),
  },
  (t) => [
    check("harvest_amount_check", sql`${t.count} is not null or ${t.weightG} is not null`),
    check("harvest_quality_check", sql`${t.quality} between 1 and 5`),
    index("harvest_plant_idx").on(t.plantId, t.time),
  ],
);

export const healthIssue = pgTable(
  "health_issue",
  {
    id: id(),
    plantId: uuid("plant_id")
      .notNull()
      .references(() => plant.id),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    severity: text("severity").notNull(),
    startedAt: ts("started_at").notNull(),
    resolvedAt: ts("resolved_at"),
    note: text("note"),
  },
  (t) => [
    check("health_issue_kind_check", oneOf(t.kind, HEALTH_KINDS)),
    check("health_issue_severity_check", oneOf(t.severity, HEALTH_SEVERITIES)),
    index("health_issue_plant_idx").on(t.plantId),
  ],
);

export const treatment = pgTable(
  "treatment",
  {
    id: id(),
    healthIssueId: uuid("health_issue_id")
      .notNull()
      .references(() => healthIssue.id),
    time: ts("time").notNull(),
    what: text("what").notNull(),
    note: text("note"),
  },
  (t) => [index("treatment_issue_idx").on(t.healthIssueId)],
);

export const healthScore = pgTable(
  "health_score",
  {
    id: id(),
    plantId: uuid("plant_id")
      .notNull()
      .references(() => plant.id),
    time: ts("time").notNull(),
    score: integer("score").notNull(),
  },
  (t) => [
    check("health_score_score_check", sql`${t.score} between 1 and 5`),
    index("health_score_plant_idx").on(t.plantId, t.time),
  ],
);

export const journalEntry = pgTable(
  "journal_entry",
  {
    id: id(),
    /** A note is about one plant or one seed batch: exactly one of the two is set. */
    plantId: uuid("plant_id").references(() => plant.id),
    batchId: uuid("batch_id").references(() => seedBatch.id),
    time: ts("time").notNull(),
    text: text("text").notNull(),
    /** Set on delete; the entry can be restored (Undo) until it's purged a day later, photos included. */
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    check("journal_entry_owner_check", sql`num_nonnulls(${t.plantId}, ${t.batchId}) = 1`),
    index("journal_entry_plant_idx").on(t.plantId, t.time),
    index("journal_entry_batch_idx").on(t.batchId, t.time),
  ],
);

/** No foreign key on owner_id: it points into the table named by owner_type. */
/** Text that is always lowercase, stored and compared: a uuid sent in capitals still matches, as in a uuid column. */
const lowerText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => v.toLowerCase(),
});

export const photo = pgTable(
  "photo",
  {
    id: id(),
    ownerType: text("owner_type").notNull(),
    /** A uuid, except a node's photos: its id is text. */
    ownerId: lowerText("owner_id").notNull(),
    takenAt: ts("taken_at").notNull(),
    file: text("file").notNull(),
    thumb: text("thumb").notNull(),
    width: integer("width"),
    height: integer("height"),
    caption: text("caption"),
    /** The plant's name when undo graduation moved this photo to its batch (from 0026 on). */
    movedFrom: text("moved_from"),
    createdAt: createdAt(),
  },
  (t) => [
    check("photo_owner_type_check", oneOf(t.ownerType, PHOTO_OWNER_TYPES)),
    index("photo_owner_idx").on(t.ownerType, t.ownerId, t.takenAt),
    index("photo_taken_idx").on(t.takenAt, t.id),
  ],
);

// ------------------------------------------------------------------------------------------ care

/** Care log (04 §3): every top-up, change, dose, watering… `data` holds litres, product, ml, pH/EC before and after. */
export const maintenance = pgTable(
  "maintenance",
  {
    id: id(),
    scopeType: text("scope_type").notNull(),
    scopeId: uuid("scope_id").notNull(),
    kind: text("kind").notNull(),
    time: ts("time").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    note: text("note"),
    source: text("source").notNull().default("user"),
    createdAt: createdAt(),
  },
  (t) => [
    check("maintenance_scope_type_check", oneOf(t.scopeType, UPKEEP_SCOPES)),
    check("maintenance_kind_check", oneOf(t.kind, CARE_KINDS)),
    index("maintenance_scope_idx").on(t.scopeType, t.scopeId, t.kind, t.time),
  ],
);

/** Pen or drop-test readings; one row per metric, rows of one logging share `entry_id`. */
export const manualReading = pgTable(
  "manual_reading",
  {
    id: id(),
    entryId: uuid("entry_id").notNull(),
    scopeType: text("scope_type").notNull(),
    scopeId: uuid("scope_id").notNull(),
    time: ts("time").notNull(),
    metric: text("metric").notNull(),
    value: real("value").notNull(),
    note: text("note"),
  },
  (t) => [
    check("manual_reading_scope_type_check", oneOf(t.scopeType, CARE_SCOPES)),
    check("manual_reading_metric_check", oneOf(t.metric, READING_METRICS)),
    index("manual_reading_scope_idx").on(t.scopeType, t.scopeId, t.metric, t.time),
    index("manual_reading_entry_idx").on(t.entryId),
  ],
);

/** Care rules; interval tasks are derived from these. `every_days` null = no reminder. */
export const careRule = pgTable(
  "care_rule",
  {
    id: id(),
    scopeType: text("scope_type").notNull(),
    scopeId: uuid("scope_id").notNull(),
    kind: text("kind").notNull(),
    everyDays: integer("every_days"),
    learn: boolean("learn").notNull().default(false),
    text: text("text"),
    enabled: boolean("enabled").notNull().default(true),
    source: text("source").notNull(),
    /** When the clock (re)started: creation, an interval change, or a skip. */
    anchorAt: ts("anchor_at").notNull().defaultNow().$defaultFn(appNow),
    snoozedUntil: date("snoozed_until"),
    createdAt: createdAt(),
  },
  (t) => [
    check("care_rule_scope_type_check", oneOf(t.scopeType, UPKEEP_SCOPES)),
    check("care_rule_kind_check", oneOf(t.kind, CARE_KINDS)),
    check("care_rule_source_check", oneOf(t.source, ["template", "user"])),
    check("care_rule_every_days_check", sql`${t.everyDays} is null or ${t.everyDays} between 1 and 365`),
    uniqueIndex("care_rule_scope_kind_uq").on(t.scopeType, t.scopeId, t.kind).where(sql`${t.kind} <> 'custom'`),
  ],
);

/** One-off tasks: custom dated ones, adjust tasks opened by an out-of-range reading, and "Take off heat" on a tray. */
export const task = pgTable(
  "task",
  {
    id: id(),
    ruleId: uuid("rule_id").references(() => careRule.id, { onDelete: "set null" }),
    scopeType: text("scope_type").notNull(),
    scopeId: uuid("scope_id").notNull(),
    kind: text("kind").notNull(),
    due: date("due").notNull(),
    state: text("state").notNull().default("open"),
    snoozedUntil: date("snoozed_until"),
    text: text("text"),
    source: text("source").notNull(),
    metric: text("metric"),
    doneAt: ts("done_at"),
    /**
     * Reading and heat tasks: who closed it. grower: done or skipped; reading: a hand reading in range; sensor: the
     * node. Empty on a closed heat task = it closed by itself.
     */
    closedBy: text("closed_by"),
    maintenanceId: uuid("maintenance_id"),
    /** Heat tasks: the seed batch whose sprouts opened it. */
    batchId: uuid("batch_id").references(() => seedBatch.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    check("task_scope_type_check", oneOf(t.scopeType, UPKEEP_SCOPES)),
    check("task_closed_by_check", oneOf(t.closedBy, ["grower", "reading", "sensor"])),
    check("task_kind_check", oneOf(t.kind, CARE_KINDS)),
    check("task_state_check", oneOf(t.state, ["open", "done", "snoozed", "skipped"])),
    check("task_source_check", oneOf(t.source, ["reading", "one_off", "heat"])),
    uniqueIndex("task_open_reading_uq")
      .on(t.scopeType, t.scopeId, t.kind)
      .where(sql`${t.state} = 'open' and ${t.source} = 'reading'`),
    uniqueIndex("task_open_heat_uq")
      .on(t.scopeType, t.scopeId)
      .where(sql`${t.state} = 'open' and ${t.source} = 'heat'`),
    index("task_open_idx").on(t.state, t.due),
  ],
);

export const setting = pgTable("setting", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

/** A browser subscribed to web push. Keys are secrets: never returned or exported. */
export const pushDevice = pgTable("push_device", {
  id: id(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  label: text("label").notNull().default(""),
  /** Topics it receives (TOPICS or "*"). */
  topics: jsonb("topics").notNull().default(DEFAULT_TOPICS),
  okAt: ts("ok_at"),
  error: text("error"),
  errorAt: ts("error_at"),
  createdAt: createdAt(),
});

/** An Apprise service. The URL holds its token: never returned or exported. */
export const notifyTarget = pgTable("notify_target", {
  id: id(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  topics: jsonb("topics").notNull().default(DEFAULT_TOPICS),
  enabled: boolean("enabled").notNull().default(true),
  okAt: ts("ok_at"),
  error: text("error"),
  errorAt: ts("error_at"),
  createdAt: createdAt(),
});

/** Once-only sends, e.g. "digest:2026-11-23". */
export const notifyLog = pgTable(
  "notify_log",
  {
    key: text("key").primaryKey(),
    state: text("state").notNull(),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
    detail: jsonb("detail").notNull().default({}),
  },
  (t) => [check("notify_log_state_check", oneOf(t.state, ["sent", "empty", "failed", "held"]))],
);

// ---------------------------------------------------------------------------------- activity log (MB-1)

/** Add-only: a trigger rejects every DELETE, and every UPDATE but the first `undone_by` mark. MB design §5.1. */
export const activity = pgTable(
  "activity",
  {
    id: id(),
    time: ts("time").notNull().defaultNow().$defaultFn(appNow),
    actorType: text("actor_type").notNull(),
    actorId: uuid("actor_id"),
    actorLabel: text("actor_label").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    entryType: text("entry_type"),
    entryId: text("entry_id"),
    placeId: uuid("place_id"),
    data: jsonb("data").notNull().default({}),
    reason: jsonb("reason"),
    groupId: uuid("group_id"),
    /** The entry that undid this one. No foreign key: a restore writes rows in any order. */
    undoneBy: uuid("undone_by"),
  },
  (t) => [
    check("activity_actor_type_check", oneOf(t.actorType, ACTOR_TYPES)),
    index("activity_time_idx").on(t.time, t.id),
    index("activity_target_idx").on(t.targetType, t.targetId, t.time),
    index("activity_entry_idx").on(t.entryType, t.entryId),
    index("activity_actor_idx").on(t.actorType, t.time),
    index("activity_place_idx").on(t.placeId, t.time),
    index("activity_group_idx").on(t.groupId),
  ],
);

/** Assistant keys (MB design §6.2): only the SHA-256 of the key is kept; the key itself is shown once. */
export const accessKey = pgTable(
  "access_key",
  {
    id: id(),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    hash: text("hash").notNull().unique(),
    scopes: text("scopes").array().notNull(),
    createdAt: ts("created_at").notNull().defaultNow().$defaultFn(appNow),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("access_key_active_name_uq").on(sql`lower(${t.name})`).where(sql`${t.revokedAt} is null`)],
);

/**
 * Offline queue (MC): a queued write's one-time key and the answer it got, so a resend gets the same answer instead
 * of a second row. Stored in the write's own transaction; kept 30 days.
 */
export const idempotencyKey = pgTable("idempotency_key", {
  key: uuid("key").primaryKey(),
  route: text("route").notNull(),
  status: integer("status").notNull(),
  body: jsonb("body"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------------- nodes (M2)

/** A grower's own pot node template (MG); the built-ins live in `@rhizel/shared` (`BUILTIN_TEMPLATES`). */
export const nodeTemplate = pgTable(
  "node_template",
  {
    id: id(),
    name: text("name").notNull(),
    icon: text("icon").notNull(),
    potType: text("pot_type").notNull(),
    ports: jsonb("ports").$type<Ports>().notNull(),
    trigger: jsonb("trigger").$type<Trigger>().notNull(),
    button: text("button").notNull(),
    reportS: integer("report_s").notNull(),
    /** Null: follow the global status light settings. */
    light: jsonb("light").$type<NodeLightConfig>(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
  },
  (t) => [
    check("node_template_name_check", sql`char_length(${t.name}) between 1 and 40`),
    check("node_template_pot_type_check", oneOf(t.potType, PASSIVE_POT_TYPES)),
    check("node_template_button_check", oneOf(t.button, POT_BUTTONS)),
    check(
      "node_template_report_s_check",
      sql`${t.reportS} >= ${sql.raw(String(WAKE_MIN_S))} and ${t.reportS} <= ${sql.raw(String(WAKE_MAX_S))}`,
    ),
    uniqueIndex("node_template_name_uq").on(sql`lower(${t.name})`),
  ],
);

/** A Rhizel ESP32 board (07 §0). The id is the node's own (`rz-<role>-<mac6>`); history is never deleted. */
export const node = pgTable(
  "node",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    role: text("role").notNull(),
    status: text("status").notNull().default("waiting"),
    simulated: boolean("simulated").notNull().default(false),
    /** Simulated nodes only: kind, login, drift state, overrides (design §7). */
    sim: jsonb("sim").$type<Record<string, unknown>>(),
    power: text("power").notNull().default("usb"),
    reportS: integer("report_s"),
    rackId: uuid("rack_id").references(() => rack.id, { onDelete: "set null" }),
    chemS: integer("chem_s"),
    tdsFactor: real("tds_factor"),
    lightConfig: jsonb("light_config").$type<NodeLightConfig>(),
    lastMeta: jsonb("last_meta").$type<Record<string, unknown>>(),
    metaAt: ts("meta_at"),
    safety: jsonb("safety").$type<SafetyPayload>(),
    safetyAt: ts("safety_at"),
    conn: text("conn").notNull().default("unknown"),
    connAt: ts("conn_at"),
    nextWakeAt: ts("next_wake_at"),
    lastSeenAt: ts("last_seen_at"),
    badCount: integer("bad_count").notNull().default(0),
    badLast: jsonb("bad_last").$type<{ at: string; topic: string; error: string }>(),
    /** `app`: made by the app (pairing, setup code); `outside`: the script or by hand. */
    credential: text("credential").notNull().default("outside"),
    credentialAt: ts("credential_at"),
    /** Pot node settings (MG), null on other nodes. A built-in template key or a grower's template, never both. */
    templateKey: text("template_key"),
    templateId: uuid("template_id").references(() => nodeTemplate.id, { onDelete: "set null" }),
    potPorts: jsonb("pot_ports").$type<Ports>(),
    /** `{ mode: "off" }` on pot nodes from before MG: their readings make nothing due until the grower picks one. */
    potTrigger: jsonb("pot_trigger").$type<Trigger>(),
    potButton: text("pot_button"),
    /** The light state last sent in a wake's `set_attention` reply, for the node page. */
    lastAttention: text("last_attention"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
    removedAt: ts("removed_at"),
  },
  (t) => [
    aliasCap("node", t),
    check("node_template_one_check", sql`${t.templateKey} is null or ${t.templateId} is null`),
    check("node_template_key_check", sql`${t.templateKey} is null or ${oneOf(t.templateKey, PASSIVE_POT_TYPES)}`),
    check("node_pot_button_check", sql`${t.potButton} is null or ${oneOf(t.potButton, POT_BUTTONS)}`),
    check("node_status_check", oneOf(t.status, NODE_STATUSES)),
    check("node_conn_check", oneOf(t.conn, NODE_CONN)),
    check("node_power_check", oneOf(t.power, ["usb", "battery"])),
    check("node_credential_check", oneOf(t.credential, ["app", "outside"])),
    check("node_chem_s_check", sql`${t.chemS} is null or (${t.chemS} >= 30 and ${t.chemS} <= 3600)`),
    check("node_tds_factor_check", sql`${t.tdsFactor} is null or (${t.tdsFactor} >= 0.4 and ${t.tdsFactor} <= 1.0)`),
  ],
);

/** One sensor or actuator a node exposes; `gone_at` when its meta stopped listing it. */
export const entity = pgTable(
  "entity",
  {
    nodeId: text("node_id")
      .notNull()
      .references(() => node.id),
    entityId: text("entity_id").notNull(),
    kind: text("kind").notNull(),
    class: text("class"),
    unit: text("unit"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow().$defaultFn(appNow),
    goneAt: ts("gone_at"),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.entityId] })],
);

/** "Entity rz-unit-a1b2c3/ph measures reservoir R-1" over a time range (07 §1). */
export const binding = pgTable(
  "binding",
  {
    id: id(),
    nodeId: text("node_id")
      .notNull()
      .references(() => node.id),
    entityId: text("entity_id").notNull(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    role: text("role").notNull(),
    validFrom: ts("valid_from").notNull().defaultNow().$defaultFn(appNow),
    validTo: ts("valid_to"),
    verifiedAt: ts("verified_at"),
  },
  (t) => [
    check("binding_target_type_check", oneOf(t.targetType, BINDING_TARGET_TYPES)),
    index("binding_target_idx").on(t.targetType, t.targetId),
    uniqueIndex("binding_open_uq").on(t.nodeId, t.entityId).where(sql`${t.validTo} is null`),
  ],
);

/** Probe calibration records (pH, EC, soil moisture) persisted on commit (M5b). */
export const calibration = pgTable(
  "calibration",
  {
    id: id(),
    nodeId: text("node_id")
      .notNull()
      .references(() => node.id),
    entityId: text("entity_id").notNull(),
    time: ts("time").notNull(),
    points: jsonb("points").$type<CalibrationPointView[]>().notNull(),
    slopePct: real("slope_pct"),
    offsetMv: real("offset_mv"),
    kFactor: real("k_factor"),
    createdAt: createdAt(),
  },
  (t) => [index("calibration_node_entity_time_idx").on(t.nodeId, t.entityId, t.time)],
);

/** Monthly safety probe verification records (WS-VER-02, M5c). */
export const safetyTest = pgTable(
  "safety_test",
  {
    id: id(),
    nodeId: text("node_id")
      .notNull()
      .references(() => node.id),
    entityId: text("entity_id").notNull(),
    time: ts("time").notNull(),
    result: text("result").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    check("safety_test_result_check", oneOf(t.result, SAFETY_TEST_RESULTS)),
    index("safety_test_node_entity_time_idx").on(t.nodeId, t.entityId, t.time),
  ],
);

/** Raw node values, a Timescale hypertable kept 30 days. Booleans are 1 / 0; extras (volts, mode) in `data`. */
export const sample = pgTable(
  "sample",
  {
    time: ts("time").notNull(),
    nodeId: text("node_id").notNull(),
    entityId: text("entity_id").notNull(),
    value: doublePrecision("value"),
    quality: text("quality").notNull().default("ok"),
    data: jsonb("data").$type<Record<string, unknown>>(),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.entityId, t.time] })],
);

const rollup = (name: string) =>
  pgTable(
    name,
    {
      bucket: ts("bucket").notNull(),
      nodeId: text("node_id").notNull(),
      entityId: text("entity_id").notNull(),
      avg: doublePrecision("avg").notNull(),
      min: doublePrecision("min").notNull(),
      max: doublePrecision("max").notNull(),
      n: integer("n").notNull(),
    },
    (t) => [primaryKey({ columns: [t.nodeId, t.entityId, t.bucket] })],
  );
/** 5-minute averages, kept a year (filled by the server every 5 minutes). */
export const sample5m = rollup("sample_5m");
/** Hourly averages, kept forever. */
export const sample1h = rollup("sample_1h");

/** What a node said happened (its `event` topic) and what the server saw (came online, config applied, …). */
export const nodeEvent = pgTable(
  "node_event",
  {
    id: id(),
    time: ts("time").notNull(),
    nodeId: text("node_id")
      .notNull()
      .references(() => node.id),
    type: text("type").notNull(),
    entityId: text("entity_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("node_event_node_idx").on(t.nodeId, t.time),
    /** A press the node re-sends after a failed connect is the same press (MG dedupe by node and time). */
    uniqueIndex("node_event_button_press_uq").on(t.nodeId, t.time).where(sql`${t.type} = 'button_press'`),
  ],
);

/** The config the server wants on a node and what it last reported (03 §3). `rev` = Unix seconds of the change. */
export const nodeConfig = pgTable("node_config", {
  nodeId: text("node_id")
    .primaryKey()
    .references(() => node.id),
  rev: integer("rev").notNull(),
  desired: jsonb("desired").$type<Record<string, unknown>>().notNull(),
  desiredAt: ts("desired_at").notNull(),
  reportedRev: integer("reported_rev"),
  reported: jsonb("reported").$type<Record<string, unknown>>(),
  reportedAt: ts("reported_at"),
  rejected: jsonb("rejected").$type<string[]>(),
});

/** Something the grower would like to get; got when a packet or plant is added from it. */
export const wish = pgTable(
  "wish",
  {
    id: id(),
    speciesId: text("species_id").references(() => species.id),
    speciesText: text("species_text"),
    cultivar: text("cultivar"),
    form: text("form").notNull(),
    source: text("source"),
    link: text("link"),
    /** First day of the month it becomes ready. */
    fromMonth: date("from_month"),
    notes: text("notes"),
    gotAt: ts("got_at"),
    gotPacketId: uuid("got_packet_id").references(() => seedPacket.id, { onDelete: "set null" }),
    gotPlantId: uuid("got_plant_id").references(() => plant.id, { onDelete: "set null" }),
    /** What the grower had written as the species when got linked a real one; put back restores it. */
    gotSpeciesText: text("got_species_text"),
    createdAt: createdAt(),
  },
  (t) => [
    index("wish_got_packet_idx").on(t.gotPacketId),
    index("wish_got_plant_idx").on(t.gotPlantId),
    check("wish_form_check", oneOf(t.form, WISH_FORMS)),
    check(
      "wish_name_check",
      sql`${t.speciesId} IS NOT NULL OR ${t.speciesText} IS NOT NULL OR ${t.cultivar} IS NOT NULL`,
    ),
    check("wish_species_check", sql`${t.speciesId} IS NULL OR ${t.speciesText} IS NULL`),
    check("wish_got_link_check", sql`${t.gotPacketId} IS NULL OR ${t.gotPlantId} IS NULL`),
    check(
      "wish_got_check",
      sql`${t.gotAt} IS NOT NULL OR (${t.gotPacketId} IS NULL AND ${t.gotPlantId} IS NULL AND ${t.gotSpeciesText} IS NULL)`,
    ),
  ],
);

// ---------------------------------------------------------------------------------- feedback (developer mode)

/** Notes the grower leaves about the app itself, with a screenshot and the context it was taken in. */
export const feedback = pgTable(
  "feedback",
  {
    id: id(),
    category: text("category").notNull(),
    note: text("note").notNull(),
    status: text("status").notNull().default("open"),
    fixedNote: text("fixed_note"),
    fixedAt: ts("fixed_at"),
    image: text("image"),
    thumb: text("thumb"),
    width: integer("width"),
    height: integer("height"),
    context: jsonb("context").$type<FeedbackContext>().notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
  },
  (t) => [
    check("feedback_category_check", oneOf(t.category, FEEDBACK_CATEGORIES)),
    check("feedback_status_check", oneOf(t.status, FEEDBACK_STATUSES)),
    index("feedback_status_idx").on(t.status, t.createdAt),
  ],
);

// ---- gear

export const equipment = pgTable(
  "equipment",
  {
    id: id(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => location.id),
    rackId: uuid("rack_id").references(() => rack.id),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    power: text("power").notNull().default("fixed"),
    watts: real("watts"),
    hoursPerDay: real("hours_per_day"),
    inUseSince: date("in_use_since").notNull().default(sql`current_date`).$defaultFn(appToday),
    notes: text("notes"),
    status: text("status").notNull().default("active"),
    retiredAt: ts("retired_at"),
    /** Reaches everything in its room; its period serves stay empty (a room cost). */
    wholeRoom: boolean("whole_room").notNull().default(false),
    /** Lights: dim %; fans: speed step. Never a safety input (MZ slice 2). */
    level: smallint("level"),
    levelMax: smallint("level_max"),
    /** The level when `measuredWatts` was typed. */
    measuredLevel: smallint("measured_level"),
    onAt: time("on_at"),
    offAt: time("off_at"),
    setpointC: real("setpoint_c"),
    measuredWatts: real("measured_watts"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("equipment", t),
    check("equipment_kind_check", oneOf(t.kind, EQUIPMENT_KINDS)),
    check("equipment_power_check", oneOf(t.power, EQUIPMENT_POWER)),
    check("equipment_status_check", oneOf(t.status, EQUIPMENT_STATUSES)),
    check("equipment_watts_check", sql`${t.watts} is null or ${t.watts} > 0`),
    check("equipment_hours_check", sql`${t.hoursPerDay} is null or (${t.hoursPerDay} > 0 and ${t.hoursPerDay} <= 24)`),
    check(
      "equipment_level_check",
      sql`(${t.level} is null) = (${t.levelMax} is null) and (${t.level} is null or ${t.level} between 1 and ${t.levelMax}) and (${t.levelMax} is null or ${t.levelMax} between 2 and 100)`,
    ),
    check(
      "equipment_schedule_check",
      sql`(${t.onAt} is null) = (${t.offAt} is null) and (${t.onAt} is null or ${t.onAt} <> ${t.offAt})`,
    ),
    check("equipment_setpoint_check", sql`${t.setpointC} is null or ${t.setpointC} between 5 and 45`),
    check("equipment_measured_check", sql`${t.measuredWatts} is null or ${t.measuredWatts} > 0`),
    index("equipment_location_idx").on(t.locationId),
    index("equipment_rack_idx").on(t.rackId),
  ],
);

/**
 * A camera's connection (equipment of kind `camera`). `username` and `secret` (a password or token) are write-only:
 * no answer, log, export or backup carries them. `refusedAt`: it refused this login, so it isn't asked again until
 * the connection changes or the grower tests it (cameras lock out). Pictures and other state live in memory.
 */
export const camera = pgTable(
  "camera",
  {
    equipmentId: uuid("equipment_id")
      .primaryKey()
      .references(() => equipment.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    /** Its MJPEG video, if it has one: only asked while someone watches live. */
    liveUrl: text("live_url"),
    loginKind: text("login_kind").notNull(),
    username: text("username"),
    secret: text("secret"),
    refusedAt: ts("refused_at"),
    /** Its options (CameraOptions). `timelapse`: keep a picture every `timelapse_every_min` while the light is on. */
    timelapse: boolean("timelapse").notNull().default(false),
    showEveryS: integer("show_every_s").notNull().default(5),
    savePictures: boolean("save_pictures").notNull().default(false),
    timelapseEveryMin: integer("timelapse_every_min").notNull().default(60),
    /** Days every picture is kept; after them one a day (`then_daily`) or none. */
    keepDays: integer("keep_days").notNull().default(90),
    thenDaily: boolean("then_daily").notNull().default(true),
    /** Off: backups leave its camera_still rows and files out. */
    inBackups: boolean("in_backups").notNull().default(false),
    /** A page of the camera's own, only shown as a link. */
    timelapseLink: text("timelapse_link"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
  },
  (t) => [
    check("camera_login_kind_check", oneOf(t.loginKind, CAMERA_LOGIN_KINDS)),
    check("camera_login_check", sql`${t.loginKind} = 'password' or ${t.username} is null`),
    check("camera_secret_check", sql`${t.loginKind} <> 'none' or ${t.secret} is null`),
    check("camera_show_every_check", sql`${t.showEveryS} between 2 and 3600`),
    check("camera_timelapse_every_check", sql`${t.timelapseEveryMin} between 10 and 1440`),
    check("camera_keep_days_check", sql`${t.keepDays} between 1 and 3650`),
  ],
);

/**
 * A camera's timelapse: one picture for each step of its interval, `hour_at` being the step's time (a full hour while
 * it is hourly), its file in the photos folder under `stills/`. Apart from ordinary photos: thinned out after
 * `keep_days`, and gone with the camera.
 */
export const cameraStill = pgTable(
  "camera_still",
  {
    id: id(),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "cascade" }),
    hourAt: ts("hour_at").notNull(),
    takenAt: ts("taken_at").notNull(),
    file: text("file").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    bytes: integer("bytes").notNull(),
  },
  (t) => [uniqueIndex("camera_still_hour_idx").on(t.equipmentId, t.hourAt)],
);

/**
 * Files under `stills/` that no camera_still row has, or has yet: written down in the transaction that deletes the row,
 * or before a new file is written, and struck off once the file is gone or its row is in. What a crash leaves here is
 * removed later. This instance's own, like the notify log: in no export or backup.
 */
export const cameraStillLeftover = pgTable("camera_still_leftover", { file: text("file").primaryKey() });

export const equipmentServes = pgTable(
  "equipment_serves",
  {
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.equipmentId, t.targetType, t.targetId] }),
    // The stored scope may name an area; periods hold its expansion, never the area.
    check("equipment_serves_target_type_check", oneOf(t.targetType, SCOPE_TARGETS)),
    index("equipment_serves_target_idx").on(t.targetType, t.targetId),
  ],
);

/** A light's exceptions: this thing sits beside it, not under it. No row: under. Never part of a period. */
export const lightBeside = pgTable(
  "light_beside",
  {
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.equipmentId, t.targetType, t.targetId] }),
    check("light_beside_target_type_check", oneOf(t.targetType, SERVE_TARGETS)),
    index("light_beside_target_idx").on(t.targetType, t.targetId),
  ],
);

/**
 * What an equipment's electricity was worked out from, from `starts_at` until the next period: a copy of its power,
 * watts, hours and serves (and whether it was in use) at each change, so a change never rewrites past days.
 */
export const equipmentPeriod = pgTable(
  "equipment_period",
  {
    id: id(),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipment.id, { onDelete: "cascade" }),
    startsAt: ts("starts_at").notNull().defaultNow().$defaultFn(appNow),
    active: boolean("active").notNull(),
    power: text("power").notNull(),
    watts: real("watts"),
    hoursPerDay: real("hours_per_day"),
    /** The watts the estimate used (measured, or watts at the level); null on periods before 0029: energy uses `watts`. */
    usedWatts: real("used_watts"),
    serves: jsonb("serves").$type<{ type: string; id: string }[]>().notNull().default([]),
  },
  (t) => [index("equipment_period_equipment_idx").on(t.equipmentId, t.startsAt)],
);

/**
 * A hand reading of a space or a piece of gear: lux on an area, system, vessel or plant, probe temperature on
 * equipment. No foreign key on `targetId` (it points into the table its type names); deleting the target deletes these.
 */
export const envReading = pgTable(
  "env_reading",
  {
    id: id(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    metric: text("metric").notNull(),
    value: real("value").notNull(),
    time: ts("time").notNull().defaultNow().$defaultFn(appNow),
    note: text("note"),
    /** Lux readings: `{ lights: LampState[] }`, the lights reaching the target when it was read. */
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    check("env_reading_target_check", oneOf(t.targetType, ENV_TARGETS)),
    check("env_reading_metric_check", oneOf(t.metric, ENV_METRICS)),
    index("env_reading_target_idx").on(t.targetType, t.targetId, t.metric, t.time),
  ],
);

/** The external metrics grouped by the targets they may go on (one group per distinct target list). */
const EXT_PAIRS = [
  ...EXT_METRICS.reduce((acc, m) => {
    const key = [...EXT_METRIC_INFO[m].targets].join(",");
    acc.set(key, [...(acc.get(key) ?? []), m]);
    return acc;
  }, new Map<string, string[]>()),
].map(([targets, metrics]) => ({ metrics, targets: targets.split(",") }));

/**
 * A broker login for an external publisher (MQ): a Zigbee2MQTT bridge, a plug, a bridge from another broker. It
 * may write and read under its prefixes only (the broker's ACL); Rhizel keeps no copy of its password.
 */
export const extLogin = pgTable(
  "ext_login",
  {
    id: id(),
    name: text("name").notNull(),
    username: text("username").notNull().unique(),
    prefixes: text("prefixes").array().notNull(),
    createdAt: createdAt(),
    passwordSetAt: ts("password_set_at"),
    /**
     * The broker holds this username for another Rhizel on the same broker (set by reconcile): a new password needs
     * the grower's yes to take it over. The broker is the truth: reconcile sets it again after a restore.
     */
    heldElsewhere: boolean("held_elsewhere").notNull().default(false),
  },
  (t) => [
    check("ext_login_username_check", sql`${t.username} ~ '^ext-[a-z0-9-]{1,40}$'`),
    check("ext_login_prefixes_check", sql`cardinality(${t.prefixes}) between 1 and 4`),
  ],
);

/**
 * An external device (MQ): one exact MQTT topic of the grower's own. Never under `rhizel/` (checked here as well as
 * in every write path: a hand-edited backup can't bring one in). External values are never a safety input (06
 * WS-DET-10).
 */
export const extDevice = pgTable(
  "ext_device",
  {
    id: id(),
    name: text("name").notNull(),
    aliases: aliasesCol(),
    topic: text("topic").notNull().unique(),
    enabled: boolean("enabled").notNull().default(true),
    staleAfterS: integer("stale_after_s").notNull().default(7200),
    onWords: text("on_words").array().notNull().default(sql`'{on,true,1,open}'::text[]`),
    offWords: text("off_words").array().notNull().default(sql`'{off,false,0,closed}'::text[]`),
    /** The newest message, cut to 2 KiB, for the test view (retained ones too). */
    lastPayload: text("last_payload"),
    /** The newest live (not retained) message. */
    lastAt: ts("last_at"),
    badCount: integer("bad_count").notNull().default(0),
    lastError: text("last_error"),
    lastErrorAt: ts("last_error_at"),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
  },
  (t) => [
    aliasCap("ext_device", t),
    check("ext_device_stale_check", sql`${t.staleAfterS} between 300 and 604800`),
    check(
      "ext_device_topic_check",
      sql`octet_length(${t.topic}) between 1 and 200 and strpos(${t.topic}, '+') = 0 and strpos(${t.topic}, '#') = 0
        and left(${t.topic}, 1) not in ('$', '/')
        and lower(split_part(${t.topic}, '/', 1)) <> 'rhizel'`,
    ),
  ],
);

/**
 * One reading taken out of a device's messages: a path to a metric on a place or a piece of equipment. Both target
 * columns null: not placed (nothing is stored). No foreign key on `targetId` (as `env_reading`).
 */
export const extMapping = pgTable(
  "ext_mapping",
  {
    id: id(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => extDevice.id, { onDelete: "cascade" }),
    path: text("path").notNull().default(""),
    metric: text("metric").notNull(),
    targetType: text("target_type"),
    targetId: uuid("target_id"),
    scale: real("scale").notNull().default(1),
    offset: real("offset").notNull().default(0),
    alertMin: real("alert_min"),
    alertMax: real("alert_max"),
    lastValue: real("last_value"),
    lastAt: ts("last_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ext_mapping_device_path_metric_uq").on(t.deviceId, t.path, t.metric),
    check("ext_mapping_metric_check", oneOf(t.metric, EXT_METRICS)),
    check("ext_mapping_target_type_check", oneOf(t.targetType, EXT_TARGET_TYPES)),
    check("ext_mapping_target_both_check", sql`(${t.targetType} is null) = (${t.targetId} is null)`),
    check(
      "ext_mapping_pairing_check",
      sql`${t.targetType} is null or ${sql.join(
        EXT_PAIRS.map((g) => sql`(${oneOf(t.metric, g.metrics)} and ${oneOf(t.targetType, g.targets)})`),
        sql` or `,
      )}`,
    ),
    check(
      "ext_mapping_limits_check",
      sql`(${t.alertMin} is null and ${t.alertMax} is null) or ${oneOf(t.metric, EXT_LIMIT_METRICS)}`,
    ),
    index("ext_mapping_target_idx").on(t.targetType, t.targetId),
  ],
);

/**
 * External values (MQ), a Timescale hypertable kept 30 days. Each row carries its target: moving a reading keeps
 * the old values with the old place. Separate from `sample` on purpose: nothing that reads node values (the safety
 * rules, node health) can see these.
 */
export const extSample = pgTable(
  "ext_sample",
  {
    time: ts("time").notNull(),
    mappingId: uuid("mapping_id").notNull(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    metric: text("metric").notNull(),
    value: real("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mappingId, t.time] }),
    index("ext_sample_target_idx").on(t.targetType, t.targetId, t.metric, t.time.desc()),
  ],
);

const extRollup = (name: string) =>
  pgTable(
    name,
    {
      bucket: ts("bucket").notNull(),
      mappingId: uuid("mapping_id").notNull(),
      targetType: text("target_type").notNull(),
      targetId: uuid("target_id").notNull(),
      metric: text("metric").notNull(),
      avg: doublePrecision("avg").notNull(),
      min: doublePrecision("min").notNull(),
      max: doublePrecision("max").notNull(),
      n: integer("n").notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.mappingId, t.targetType, t.targetId, t.metric, t.bucket] }),
      index(`${name}_target_idx`).on(t.targetType, t.targetId, t.metric, t.bucket),
    ],
  );
/** 5-minute averages of external values, kept a year. */
export const extSample5m = extRollup("ext_sample_5m");
/** Hourly averages of external values, kept forever. */
export const extSample1h = extRollup("ext_sample_1h");

export const product = pgTable(
  "product",
  {
    id: id(),
    name: text("name").notNull(),
    productRole: text("product_role").notNull(),
    unit: text("unit").notNull(),
    dosePerL: real("dose_per_l"),
    doseByStage: jsonb("dose_by_stage").$type<Record<string, number>>().notNull().default({}),
    notes: text("notes"),
    archivedAt: ts("archived_at"),
    aliases: aliasesCol(),
    createdAt: createdAt(),
  },
  (t) => [
    aliasCap("product", t),
    check("product_role_check", oneOf(t.productRole, PRODUCT_ROLES)),
    check("product_unit_check", oneOf(t.unit, PRODUCT_UNITS)),
    check("product_dose_check", sql`${t.dosePerL} is null or ${t.dosePerL} >= 0`),
  ],
);

export const productContainer = pgTable(
  "product_container",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => product.id, { onDelete: "cascade" }),
    size: real("size").notNull(),
    openedOn: date("opened_on").notNull(),
    /** The purchase line this container was bought on; null when untracked or the purchase was deleted. */
    purchaseLineId: uuid("purchase_line_id").references(() => purchaseLine.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    check("product_container_size_check", sql`${t.size} > 0`),
    index("product_container_product_idx").on(t.productId, t.openedOn),
    index("product_container_purchase_line_idx").on(t.purchaseLineId),
  ],
);

export const productUse = pgTable(
  "product_use",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => product.id),
    containerId: uuid("container_id")
      .notNull()
      .references(() => productContainer.id),
    amount: real("amount").notNull(),
    time: ts("time").notNull(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    maintenanceId: uuid("maintenance_id").references(() => maintenance.id, { onDelete: "cascade" }),
    treatmentId: uuid("treatment_id").references(() => treatment.id, { onDelete: "cascade" }),
    context: text("context").notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    check("product_use_target_type_check", oneOf(t.targetType, USE_TARGETS)),
    check("product_use_context_check", oneOf(t.context, USE_CONTEXTS)),
    check("product_use_amount_check", sql`${t.amount} > 0`),
    check("product_use_one_log_check", sql`not (${t.maintenanceId} is not null and ${t.treatmentId} is not null)`),
    index("product_use_product_idx").on(t.productId, t.time),
    index("product_use_target_idx").on(t.targetType, t.targetId, t.time),
    index("product_use_container_idx").on(t.containerId),
    index("product_use_maintenance_idx").on(t.maintenanceId),
    index("product_use_treatment_idx").on(t.treatmentId),
  ],
);

// ---- costs

/** Unit prices are numeric(12,4); `mode: "number"` hands them to the engine as JS numbers. */
const price = (name: string) => numeric(name, { precision: 12, scale: 4, mode: "number" });

export const purchase = pgTable(
  "purchase",
  {
    id: id(),
    boughtOn: date("bought_on").notNull(),
    shop: text("shop"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("purchase_bought_on_idx").on(t.boughtOn)],
);

export const purchaseLine = pgTable(
  "purchase_line",
  {
    id: id(),
    purchaseId: uuid("purchase_id")
      .notNull()
      .references(() => purchase.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    what: text("what").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    quantity: integer("quantity").notNull().default(1),
    linkType: text("link_type"),
    linkId: uuid("link_id"),
    splitMode: text("split_mode"),
  },
  (t) => [
    check("purchase_line_amount_check", sql`${t.amountMinor} >= 0`),
    check("purchase_line_quantity_check", sql`${t.quantity} >= 1`),
    check("purchase_line_link_type_check", sql`${t.linkType} is null or ${oneOf(t.linkType, LINK_TYPES)}`),
    check("purchase_line_split_mode_check", sql`${t.splitMode} is null or ${oneOf(t.splitMode, SPLIT_MODES)}`),
    check("purchase_line_link_pair_check", sql`(${t.linkType} is null) = (${t.linkId} is null)`),
    check("purchase_line_link_split_check", sql`not (${t.linkType} is not null and ${t.splitMode} is not null)`),
    // One line per packet, equipment or plant; products (see LINK_TYPES) may have many lines, one per container.
    uniqueIndex("purchase_line_link_unique")
      .on(t.linkType, t.linkId)
      .where(sql`link_type in ('packet','equipment','plant')`),
    index("purchase_line_link_idx").on(t.linkType, t.linkId),
    index("purchase_line_purchase_idx").on(t.purchaseId, t.position),
  ],
);

export const purchaseShare = pgTable(
  "purchase_share",
  {
    lineId: uuid("line_id")
      .notNull()
      .references(() => purchaseLine.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    typed: numeric("typed", { precision: 14, scale: 4, mode: "number" }),
    shareMinor: bigint("share_minor", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lineId, t.targetType, t.targetId] }),
    check("purchase_share_target_type_check", oneOf(t.targetType, SHARE_TARGETS)),
    index("purchase_share_target_idx").on(t.targetType, t.targetId),
  ],
);

export const energyPrice = pgTable(
  "energy_price",
  {
    id: id(),
    fromOn: date("from_on").notNull().unique(),
    perKwh: price("per_kwh").notNull(),
  },
  (t) => [check("energy_price_per_kwh_check", sql`${t.perKwh} > 0`)],
);

export const marketPrice = pgTable(
  "market_price",
  {
    id: id(),
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    fromOn: date("from_on").notNull(),
    perKg: price("per_kg"),
    perPiece: price("per_piece"),
  },
  (t) => [
    check("market_price_one_check", sql`${t.perKg} is not null or ${t.perPiece} is not null`),
    uniqueIndex("market_price_species_from_unique").on(t.speciesId, t.fromOn),
  ],
);

/** The grower's own targets for a system (M5a design §1); no row = the plants' range (or the built-in one). */
export const target = pgTable(
  "target",
  {
    systemId: uuid("system_id")
      .notNull()
      .references(() => system.id),
    metric: text("metric").notNull(),
    min: real("min"),
    max: real("max"),
    critMin: real("crit_min"),
    critMax: real("crit_max"),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
  },
  (t) => [
    primaryKey({ columns: [t.systemId, t.metric] }),
    check("target_metric_check", oneOf(t.metric, TARGET_METRICS)),
  ],
);

/**
 * Something wrong now (M5a design §2). One open per scope, kind and metric; it closes when the condition does.
 * scope_id: a system or reservoir uuid, a node id, or "broker".
 */
export const alert = pgTable(
  "alert",
  {
    id: id(),
    scopeType: text("scope_type").notNull(),
    scopeId: text("scope_id").notNull(),
    kind: text("kind").notNull(),
    metric: text("metric"),
    severity: text("severity").notNull(),
    openedAt: ts("opened_at").notNull(),
    closedAt: ts("closed_at"),
    ackedAt: ts("acked_at"),
    /** Who said "Got it" (an actor label). */
    ackedBy: text("acked_by"),
    value: real("value"),
    limit: real("limit"),
    /** On a test system or a simulated node: sends nothing unless Settings › Developer says so. */
    test: boolean("test").notNull().default(false),
    /** The last time it was sent (Urgent repeats every 30 min until acknowledged). */
    notifiedAt: ts("notified_at"),
    /** Held by quiet hours or away mode: sent once they end, if still open. */
    heldAt: ts("held_at"),
    /** It went out as Urgent: its clearing gets a "back to normal". */
    urgentSent: boolean("urgent_sent").notNull().default(false),
  },
  (t) => [
    check("alert_scope_type_check", oneOf(t.scopeType, ALERT_SCOPES)),
    check("alert_kind_check", oneOf(t.kind, ALERT_KINDS)),
    check("alert_severity_check", oneOf(t.severity, ["warning", "critical"])),
    uniqueIndex("alert_open_uq")
      .on(t.scopeType, t.scopeId, t.kind, sql`coalesce(${t.metric}, '')`)
      .where(sql`${t.closedAt} is null`),
    index("alert_recent_idx").on(t.closedAt, t.openedAt),
  ],
);

/** A care guide: Markdown advice about one thing. No foreign key to it: a guide outlives a deleted thing. */
export const guide = pgTable(
  "guide",
  {
    id: id(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    targetType: text("target_type", { enum: GUIDE_TARGETS }).notNull(),
    /** A uuid, except a species or node id. */
    targetId: text("target_id").notNull(),
    createdAt: createdAt(),
    updatedAt: ts("updated_at").notNull().defaultNow().$defaultFn(appNow),
    changedByType: text("changed_by_type", { enum: ACTOR_TYPES }).notNull(),
    changedByLabel: text("changed_by_label").notNull(),
  },
  (t) => [
    index("guide_target_idx").on(t.targetType, t.targetId),
    check("guide_target_type_check", oneOf(t.targetType, GUIDE_TARGETS)),
  ],
);
