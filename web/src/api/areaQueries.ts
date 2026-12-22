import type { AreaInput, AreaMove, AreaPatch, AreaView } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";

const areaKeys = {
  list: (locationId?: string) => ["areas", locationId ?? "all"] as const,
};

/** A room's areas, or every area with no room given. */
export function useAreas(locationId?: string, enabled = true) {
  return useQuery({
    queryKey: areaKeys.list(locationId),
    queryFn: () => apiFetch<AreaView[]>(`/api/areas${qs({ location_id: locationId })}`),
    enabled,
  });
}

/** An area change moves counts, today's money split and what the lamps reach. */
function useAreaChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      for (const k of ["areas", "systems", "vessels", "batches", "plants", "equipment", "affects", "costs"])
        void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

export const useCreateArea = () =>
  useAreaChange((body: AreaInput) => apiFetch<AreaView>("/api/areas", { method: "POST", json: body }));

export const usePatchArea = (id: string) =>
  useAreaChange((body: AreaPatch) => apiFetch<AreaView>(`/api/areas/${id}`, { method: "PATCH", json: body }));

export const useDeleteArea = (id: string) =>
  useAreaChange(() => apiFetch<void>(`/api/areas/${id}`, { method: "DELETE" }));

/** Several systems and vessels to one area of their room, or out of areas (area_id null). */
export const useMoveToArea = () =>
  useAreaChange((body: AreaMove) =>
    apiFetch<{ area: AreaView | null; count: number }>("/api/areas/move", { method: "POST", json: body }),
  );
