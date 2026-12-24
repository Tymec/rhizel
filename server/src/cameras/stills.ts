import {
  CAMERA_OPTION_DEFAULTS,
  type CameraSpace,
  type CameraSpaceAction,
  SPACE_OLD_DAYS,
  type TimelapseMode,
  type TimelapsePicture,
} from "@rhizel/shared";
import { and, asc, count, eq, gt, inArray, type SQL, sql, sum } from "drizzle-orm";
import type { Db, Executor } from "../db/client.js";
import { camera, cameraStill, cameraStillLeftover } from "../db/schema.js";
import { removePhotoFiles } from "../photos/store.js";

const s = cameraStill;
type StillRow = typeof cameraStill.$inferSelect;

/** Where a picture's file goes in the photos folder: by its hour, named by its id (a restore checks this form). */
export const stillFile = (id: string, hour: Date) =>
  `stills/${hour.getUTCFullYear()}/${String(hour.getUTCMonth() + 1).padStart(2, "0")}/${id}.jpg`;
const STILL_FILE = /^stills\/\d{4}\/\d{2}\/([0-9a-f-]{36})\.jpg$/;
const isStillPath = (file: string) => STILL_FILE.test(file);
export const isStillFile = (file: unknown, id: unknown) =>
  typeof file === "string" && STILL_FILE.exec(file)?.[1] === id;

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

// ---------------------------------------------------------------------------------------------- deleting

/**
 * Deletes rows and notes their files in the same transaction (`camera_still_leftover`), so a crash before the files
 * are gone leaves none behind: `sweepFiles` removes them after the commit. The only way a still is deleted.
 */
async function drop(tx: Executor, which: SQL): Promise<{ file: string; bytes: number }[]> {
  const rows = await tx.execute(sql`
    WITH gone AS (DELETE FROM ${s} WHERE ${s.id} IN (${which}) RETURNING file, bytes),
      noted AS (INSERT INTO ${cameraStillLeftover} (file) SELECT file FROM gone ON CONFLICT DO NOTHING)
    SELECT file, bytes FROM gone`);
  return rows as unknown as { file: string; bytes: number }[];
}
const sizeOf = (rows: { bytes: number }[]): CameraSpace => ({
  pictures: rows.length,
  bytes: rows.reduce((sum, r) => sum + r.bytes, 0),
});

/**
 * Once a day: past its camera's `keep_days`, a day keeps the picture nearest noon, or none without `then_daily`.
 * Pictures of a camera that lost its connection are kept as a new camera's.
 */
export async function thinStills(tx: Executor, tz: string, today: string): Promise<CameraSpace> {
  const { keep_days, then_daily } = CAMERA_OPTION_DEFAULTS;
  return sizeOf(
    await drop(
      tx,
      sql`SELECT r.id FROM (
        SELECT ${s.id} AS id, ${s.equipmentId} AS equipment_id, ${dayOf(tz)} AS day, ${noonRank(tz)} AS rank FROM ${s}
      ) r LEFT JOIN ${camera} ON ${camera.equipmentId} = r.equipment_id
      WHERE r.day < ${today}::date - coalesce(${camera.keepDays}, ${keep_days}::int)
        AND (r.rank > 1 OR NOT coalesce(${camera.thenDaily}, ${then_daily}::boolean))`,
    ),
  );
}

/** The pictures one way of freeing up space deletes, of one camera. */
const freed = (equipmentId: string, action: CameraSpaceAction, tz: string, today: string): SQL => {
  const ranked = sql`SELECT ${s.id} AS id, ${s.bytes} AS bytes, ${dayOf(tz)} AS day, ${noonRank(tz)} AS rank
    FROM ${s} WHERE ${s.equipmentId} = ${equipmentId}`;
  const which = {
    keep_daily: sql`r.rank > 1`,
    older_than_30: sql`r.day < ${today}::date - ${SPACE_OLD_DAYS}::int`,
    all: sql`true`,
  }[action];
  return sql`(${ranked}) r WHERE ${which}`;
};
export async function spaceOf(
  db: Executor,
  equipmentId: string,
  action: CameraSpaceAction,
  tz: string,
  today: string,
): Promise<CameraSpace> {
  const [row] = (await db.execute(
    sql`SELECT count(*) AS n, coalesce(sum(r.bytes), 0) AS bytes FROM ${freed(equipmentId, action, tz, today)}`,
  )) as unknown as { n: string; bytes: string }[];
  return { pictures: Number(row?.n ?? 0), bytes: Number(row?.bytes ?? 0) };
}
export const freeStills = async (
  tx: Executor,
  equipmentId: string,
  action: CameraSpaceAction,
  tz: string,
  today: string,
): Promise<CameraSpace> => sizeOf(await drop(tx, sql`SELECT r.id FROM ${freed(equipmentId, action, tz, today)}`));

/** The oldest pictures of all cameras, only as many as make `bytes` of room. */
export async function dropOldest(tx: Executor, bytes: number): Promise<CameraSpace> {
  if (bytes <= 0) return { pictures: 0, bytes: 0 };
  return sizeOf(
    await drop(
      tx,
      sql`SELECT o.id FROM (
        SELECT ${s.id} AS id, sum(${s.bytes}) OVER (ORDER BY ${s.takenAt}, ${s.id} ROWS UNBOUNDED PRECEDING) - ${s.bytes} AS older
        FROM ${s}
      ) o WHERE o.older < ${bytes}::bigint`,
    ),
  );
}

export async function usedBytes(db: Executor): Promise<number> {
  const [row] = await db.select({ bytes: sum(s.bytes) }).from(s);
  return Number(row?.bytes ?? 0);
}

/** Notes a file about to be written, until its row is there. */
export const noteFile = (db: Executor, file: string) =>
  db.insert(cameraStillLeftover).values({ file }).onConflictDoNothing();
export const strikeFile = (db: Executor, file: string) =>
  db.delete(cameraStillLeftover).where(eq(cameraStillLeftover.file, file));

const SWEEP = 200;
/**
 * Removes noted files no picture has, a batch at a time. `allowed` is asked before each: null puts the rest off. Only
 * while nothing is being stored (a file is noted before its row is there). A file that can't be removed stays noted.
 */
export async function sweepFiles(db: Db, photoDir: string, allowed: () => (() => void) | null): Promise<void> {
  const l = cameraStillLeftover;
  let after = "";
  for (;;) {
    const done = allowed();
    if (!done) return;
    try {
      const rows = await db
        .select({ file: l.file, kept: s.id })
        .from(l)
        .leftJoin(s, eq(s.file, l.file))
        .where(gt(l.file, after))
        .orderBy(asc(l.file))
        .limit(SWEEP);
      if (!rows.length) return;
      after = rows.at(-1)!.file;
      const gone: string[] = [];
      await Promise.allSettled(
        rows.map(async ({ file, kept }) => {
          if (!kept && isStillPath(file)) await removePhotoFiles(photoDir, [file]);
          gone.push(file);
        }),
      );
      if (gone.length) await db.delete(l).where(inArray(l.file, gone));
    } finally {
      done();
    }
  }
}

/** For equipment's delete, through its camera hook. */
export async function countStills(db: Executor, equipmentId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(s).where(eq(s.equipmentId, equipmentId));
  return row?.n ?? 0;
}
export async function deleteStills(tx: Executor, equipmentId: string): Promise<string[]> {
  const gone = await drop(tx, sql`SELECT ${s.id} FROM ${s} WHERE ${s.equipmentId} = ${equipmentId}`);
  return gone.map((r) => r.file);
}
