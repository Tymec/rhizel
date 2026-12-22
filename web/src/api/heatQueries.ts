import type { BatchHeatView, HeatComparison, HeaterWarms, HeatPlace, PutOnHeat, TrayHeat } from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateCare } from "./careQueries";
import { apiFetch } from "./client";
import { invalidatePlaces } from "./queries";

/** The keys sit under equipment and vessels, so changes to either refresh the heat too. */
const hk = {
  warms: (equipmentId: string) => ["equipment", "warms", equipmentId] as const,
  tray: (vesselId: string) => ["vessels", "heat", vesselId] as const,
  // Both move with a saved count, so they sit under batches.
  batch: (batchId: string) => ["batches", "heat", batchId] as const,
  species: (speciesId: string) => ["batches", "heat-species", speciesId] as const,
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

export const useBatchHeat = (batchId: string) =>
  useQuery({
    queryKey: hk.batch(batchId),
    queryFn: () => apiFetch<BatchHeatView>(`/api/seed-batches/${batchId}/heat`),
  });
export const useSpeciesHeat = (speciesId: string) =>
  useQuery({
    queryKey: hk.species(speciesId),
    queryFn: () => apiFetch<HeatComparison>(`/api/species/${speciesId}/heat`),
  });

/** The tray's heat as it is now, outside React Query; null when it can't be read (offline). */
export const readTrayHeat = (vesselId: string): Promise<TrayHeat | null> =>
  apiFetch<TrayHeat>(`/api/vessels/${vesselId}/heat`).catch(() => null);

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
