import type { PotType, SimKind } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { useSingleFlight } from "./singleFlight";

/** GET /api/dev/sims: a simulated node and the faults on it now. */
export type SimView = {
  id: string;
  kind: SimKind;
  running: boolean;
  entities: string[];
  overrides: Record<string, { value?: number | boolean; quality?: string; drop?: true; until: number }>;
  drift: Record<string, number>;
  offline_until: string | null;
};

export const useSims = () =>
  useQuery({ queryKey: ["sims"], queryFn: () => apiFetch<SimView[]>("/api/dev/sims"), refetchInterval: 5000 });

function useSimMutation<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useSingleFlight(
    useMutation({
      mutationFn: fn,
      onSettled: () => {
        void qc.invalidateQueries({ queryKey: ["sims"] });
        void qc.invalidateQueries({ queryKey: ["nodes"] });
        void qc.invalidateQueries({ queryKey: ["safety"] });
      },
    }),
  );
}
export const useAddSim = () =>
  useSimMutation(({ kind, potType }: { kind: SimKind; potType?: PotType }) =>
    apiFetch<SimView>("/api/dev/sims", { method: "POST", json: { kind, ...(potType && { pot_type: potType }) } }),
  );
export const useRemoveSim = () =>
  useSimMutation((id: string) => apiFetch<void>(`/api/dev/sims/${id}`, { method: "DELETE" }));
