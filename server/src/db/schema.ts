import { COMMISSIONING_KINDS, SYSTEM_LOG_KINDS, SYSTEM_STATUSES, SYSTEM_TYPES, WATER_RISK_LEVELS } from "@hydrocore/shared";
import { sql, type SQL } from "drizzle-orm";
import { type AnyPgColumn, check, integer, jsonb, pgTable, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

/** `col IN ('a','b',…)` for a check constraint. Values are our own constants, never user input. */
const oneOf = (col: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${col} in (${sql.raw(values.map((v) => `'${v.replaceAll("'", "''")}'`).join(", "))})`;

export const SITE_STATUSES = ["active", "removed"] as const;
export const SPECIES_SOURCES = ["builtin", "user"] as const;

export const location = pgTable("location", {
  id: id(),
  name: text("name").notNull(),
  sort: integer("sort").notNull().default(0),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const rack = pgTable("rack", {
  id: id(),
  locationId: uuid("location_id").notNull().references(() => location.id),
  name: text("name").notNull(),
  dimsCm: jsonb("dims_cm"),
  createdAt: createdAt(),
});

export const system = pgTable(
  "system",
  {
    id: id(),
    locationId: uuid("location_id").notNull().references(() => location.id),
    rackId: uuid("rack_id").references(() => rack.id),
    type: text("type").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
    container: jsonb("container"),
    layout: jsonb("layout").notNull(),
    waterRiskOverride: text("water_risk_override"),
    notes: text("notes"),
    retiredAt: ts("retired_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("system_type_check", oneOf(t.type, SYSTEM_TYPES)),
    check("system_status_check", oneOf(t.status, SYSTEM_STATUSES)),
    check("system_water_risk_override_check", oneOf(t.waterRiskOverride, WATER_RISK_LEVELS)),
  ],
);

export const reservoir = pgTable("reservoir", {
  id: id(),
  systemId: uuid("system_id").notNull().references(() => system.id),
  name: text("name").notNull(),
  volumeL: real("volume_l"),
  createdAt: createdAt(),
});

export const site = pgTable(
  "site",
  {
    id: id(),
    systemId: uuid("system_id").notNull().references(() => system.id),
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
    createdAt: createdAt(),
  },
  (t) => [check("species_source_check", oneOf(t.source, SPECIES_SOURCES))],
);

export const commissioning = pgTable(
  "commissioning",
  {
    id: id(),
    systemId: uuid("system_id").references(() => system.id),
    /** No foreign key: devices arrive at M5. */
    deviceId: uuid("device_id"),
    kind: text("kind").notNull(),
    passedAt: ts("passed_at").notNull(),
    note: text("note"),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [
    check("commissioning_kind_check", oneOf(t.kind, COMMISSIONING_KINDS)),
    check("commissioning_one_owner_check", sql`(${t.systemId} is null) <> (${t.deviceId} is null)`),
  ],
);

export const systemLog = pgTable(
  "system_log",
  {
    id: id(),
    systemId: uuid("system_id").notNull().references(() => system.id),
    time: ts("time").notNull().defaultNow(),
    kind: text("kind").notNull(),
    data: jsonb("data").notNull(),
  },
  (t) => [check("system_log_kind_check", oneOf(t.kind, SYSTEM_LOG_KINDS))],
);
