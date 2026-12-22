import type { HeaterWarms, HeatPlace, PutOnHeat, TrayHeat } from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateCare } from "./careQueries";
import { apiFetch } from "./client";
import { invalidatePlaces } from "./queries";

/** The keys sit under equipment and vessels, so changes to either refresh the heat too. */
const hk = {
  warms: (equipmentId: string) => ["equipment", "warms", equipmentId] as const,
  tray: (vesselId: string) => ["vessels", "heat", vesselId] as const,
};

export const useWarms = (equipmentId: string) =>
  useQuery({
    queryKey: hk.warms(equipmentId),
    queryFn: () => apiFetch<HeaterWarms>(`/api/equipment/${equipmentId}/warms`),
  });
export const useTrayHeat = (vesselId: string) =>
  useQuery({
    queryKey: hk.tray(vesselId),
    queryFn: () => apiFetch<TrayHeat>(`/api/vessels/${vesselId}/heat`),
  });

/** Everything a moved mat shows in: heater, tray, batch, plant kind, tasks, activity and costs. */
export function invalidateHeat(qc: QueryClient) {
  invalidatePlaces(qc);
  invalidateCare(qc);
  for (const k of ["equipment-detail", "light", "batches", "species", "activity", "prices", "purchases"])
    void qc.invalidateQueries({ queryKey: [k] });
}

function useHeatChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => invalidateHeat(qc) });
}

/** Sets the whole list of places a heater warms. */
export const useMoveHeat = (equipmentId: string) =>
  useHeatChange((places: HeatPlace[]) =>
    apiFetch<HeaterWarms>(`/api/equipment/${equipmentId}/warms`, { method: "PUT", json: { places } }),
  );
export const usePutOnHeat = (vesselId: string) =>
  useHeatChange((body: PutOnHeat) =>
    apiFetch<TrayHeat>(`/api/vessels/${vesselId}/heat`, { method: "POST", json: body }),
  );
export const useTakeOffHeat = (vesselId: string) =>
  useHeatChange(() => apiFetch<TrayHeat>(`/api/vessels/${vesselId}/heat`, { method: "DELETE" }));
