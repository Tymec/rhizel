import { type EnvReadingView, type EquipmentDetail, rangeFor, todayIn } from "@rhizel/shared";
import { and, desc, eq } from "drizzle-orm";
import { listMaintenance } from "../care/logs.js";
import type { Config } from "../config.js";
import { costSummary } from "../costs/summary.js";
import type { Db } from "../db/client.js";
import { photo } from "../db/schema.js";
import { listEnvReadings } from "../env/readings.js";
import { latestLuxForAny } from "../external/read.js";
import { photoView } from "../photos/service.js";
import { timezoneFor } from "../settings/service.js";
import { deleteCountsOf, getEquipment } from "./equipment.js";

/** The equipment page: the view, this month's electricity (the Costs page's own figure) and its readings. */
export async function equipmentDetail(db: Db, config: Config, id: string): Promise<EquipmentDetail> {
  const view = await getEquipment(db, id);
  const today = todayIn(await timezoneFor(db, config));
  const month = (await costSummary(db, config, rangeFor("this_month", today))).electricity.find(
    (e) => e.equipment_id === id,
  );
  let readings: EnvReadingView[] = [];
  if (view.kind === "heater") {
    readings = await listEnvReadings(db, { target_type: "equipment", target_id: id, metric: "probe_c", limit: 10 });
  } else if (view.kind === "light") {
    const reached = [
      ...view.reaches.areas.flatMap((a) => [{ type: "area" as const, id: a.id }, ...a.items]),
      ...view.reaches.items,
    ].map((t) => ({ type: t.type, id: t.id }));
    readings = await latestLuxForAny(db, reached);
  }
  const tz = await timezoneFor(db, config);
  const photos = (
    await db
      .select()
      .from(photo)
      .where(and(eq(photo.ownerType, "equipment"), eq(photo.ownerId, id)))
      .orderBy(desc(photo.takenAt))
      .limit(24)
  ).map((p) => ({ day: todayIn(tz, p.takenAt), view: photoView(p) }));
  // Photos are not tied to a log entry, so one taken on the same day as an entry rides with it.
  const recent_log = (await listMaintenance(db, { scope_type: "equipment", scope_id: id, limit: 10 })).map((e) => ({
    ...e,
    photos: photos.filter((p) => p.day === todayIn(tz, new Date(e.time))).map((p) => p.view),
  }));
  return {
    ...view,
    recent_log,
    photos: photos.map((p) => p.view),
    month_cost_minor: month?.minor ?? null,
    month_kwh: month?.kwh ?? null,
    month_metered: month?.metered_days ? { days: month.metered_days, estimated_days: month.estimated_days } : null,
    readings,
    delete_counts: await deleteCountsOf(db, id),
  };
}
