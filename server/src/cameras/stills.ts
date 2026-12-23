import type { TimelapseMode, TimelapsePicture } from "@rhizel/shared";
import { and, count, eq, sql } from "drizzle-orm";
import type { Db, Executor } from "../db/client.js";
import { cameraStill } from "../db/schema.js";

/** Days a timelapse keeps every picture; older days keep the one nearest noon. */
export const FULL_DAYS = 90;

const s = cameraStill;
type StillRow = typeof cameraStill.$inferSelect;

/** Where a picture's file goes in the photos folder: by its hour, named by its id (a restore checks this form). */
export const stillFile = (id: string, hour: Date) =>
  `stills/${hour.getUTCFullYear()}/${String(hour.getUTCMonth() + 1).padStart(2, "0")}/${id}.jpg`;
export const isStillFile = (file: unknown, id: unknown) =>
  typeof file === "string" && /^stills\/\d{4}\/\d{2}\/([0-9a-f-]{36})\.jpg$/.exec(file)?.[1] === id;

export const pictureView = (r: StillRow): TimelapsePicture => ({
  id: r.id,
  hour_at: r.hourAt.toISOString(),
  taken_at: r.takenAt.toISOString(),
  width: r.width,
  height: r.height,
  url: `/api/equipment/${r.equipmentId}/camera/timelapse/pictures/${r.id}`,
});

/** The day a picture belongs to, in the app's time zone. */
const dayOf = (tz: string) => sql`(${s.hourAt} at time zone ${tz})::date`;
/** 1 for the picture nearest noon of its camera's day. */
const noonRank = (tz: string) => sql<number>`row_number() over (
  partition by ${s.equipmentId}, ${dayOf(tz)}
  order by abs(extract(epoch from ${s.hourAt} - ((${dayOf(tz)} + time '12:00') at time zone ${tz}))), ${s.hourAt})`;

export type StillQuery = {
  mode: TimelapseMode;
  from?: string | undefined;
  to?: string | undefined;
  /** Oldest first unless `newestFirst`; `after` is the `hour_at` of the last one on the page before. */
  newestFirst?: boolean;
  after?: string | undefined;
  limit: number;
};

/** A camera's pictures in a range of days, one page. */
export async function listStills(db: Executor, equipmentId: string, tz: string, q: StillQuery) {
  const picked = db
    .select({ id: s.id, hourAt: s.hourAt, rank: noonRank(tz).as("rank") })
    .from(s)
    .where(
      and(
        eq(s.equipmentId, equipmentId),
        q.from ? sql`${dayOf(tz)} >= ${q.from}::date` : undefined,
        q.to ? sql`${dayOf(tz)} <= ${q.to}::date` : undefined,
      ),
    )
    .as("picked");
  const inMode = q.mode === "day" ? sql`${picked.rank} = 1` : undefined;
  const [all] = await db.select({ n: count() }).from(picked).where(inMode);
  const past = q.after && (q.newestFirst ? sql`${s.hourAt} < ${q.after}` : sql`${s.hourAt} > ${q.after}`);
  const rows = await db
    .select({ row: s })
    .from(s)
    .innerJoin(picked, eq(picked.id, s.id))
    .where(and(inMode, past || undefined))
    .orderBy(q.newestFirst ? sql`${s.hourAt} desc` : s.hourAt)
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit).map((r) => r.row);
  return {
    rows: page,
    total: all?.n ?? 0,
    next: rows.length > q.limit ? (page.at(-1)?.hourAt.toISOString() ?? null) : null,
  };
}

/**
 * Keeps one picture a day of the days before `before` (YYYY-MM-DD). Returns the files of the others, to remove once
 * this is committed.
 */
export async function thinStills(db: Db, tz: string, before: string): Promise<string[]> {
  const ranked = db
    .select({ id: s.id, rank: noonRank(tz).as("rank") })
    .from(s)
    .where(sql`${dayOf(tz)} < ${before}::date`)
    .as("ranked");
  const gone = await db
    .delete(s)
    .where(sql`${s.id} in (select ${ranked.id} from ${ranked} where ${ranked.rank} > 1)`)
    .returning({ file: s.file });
  return gone.map((r) => r.file);
}

/** For equipment's delete, through its camera hook. */
export async function countStills(db: Executor, equipmentId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(s).where(eq(s.equipmentId, equipmentId));
  return row?.n ?? 0;
}
export async function deleteStills(tx: Executor, equipmentId: string): Promise<string[]> {
  const gone = await tx.delete(s).where(eq(s.equipmentId, equipmentId)).returning({ file: s.file });
  return gone.map((r) => r.file);
}
