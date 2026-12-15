import { type EnvReadingView, type EquipmentDetail, rangeFor, todayIn } from "@rhizel/shared";
import type { Config } from "../config.js";
import { costSummary } from "../costs/summary.js";
import type { Db } from "../db/client.js";
import { latestLuxFor, listEnvReadings } from "../env/readings.js";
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
    readings = await latestLuxFor(db, reached);
  }
  return {
    ...view,
    month_cost_minor: month?.minor ?? null,
    month_kwh: month?.kwh ?? null,
    readings,
    delete_counts: await deleteCountsOf(db, id),
  };
}
