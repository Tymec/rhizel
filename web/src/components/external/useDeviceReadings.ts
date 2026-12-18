import type { ExtDeviceView, ExtMetric, ExtReadingView, ExtTargetType } from "@rhizel/shared";
import { useExternal } from "../../api/externalQueries";

export type PlacedReading = { reading: ExtReadingView; device: ExtDeviceView; stale: boolean };

/** The device readings placed on one thing, from the shared device list (it refreshes on its own). */
export function useDeviceReadings(type: ExtTargetType, id: string, enabled = true): PlacedReading[] {
  const q = useExternal(enabled);
  return (q.data?.devices ?? [])
    .filter((d) => d.enabled)
    .flatMap((device) =>
      device.readings
        .filter((r) => r.target_type === type && r.target_id === id)
        .map((reading) => ({ reading, device, stale: !reading.fresh || device.status === "stale" })),
    );
}

/** The newest placed reading of one metric, if any heard. */
export const readingOf = (list: PlacedReading[], metric: ExtMetric): PlacedReading | undefined =>
  list.find((p) => p.reading.metric === metric);
