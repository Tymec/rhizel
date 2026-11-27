import type { BatchView, PacketInput, PacketPatch, PacketView } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { invalidateMoney } from "./costQueries";

export type PacketDetail = PacketView & { batch_list: BatchView[] };

const pk = {
  list: (usedUp: boolean) => ["packets", "list", usedUp] as const,
  one: (id: string) => ["packets", "one", id] as const,
};

export const usePackets = (q: { include_used_up?: boolean } = {}) =>
  useQuery({
    queryKey: pk.list(!!q.include_used_up),
    queryFn: () => apiFetch<PacketView[]>(`/api/packets${q.include_used_up ? "?include_used_up=true" : ""}`),
  });
export const usePacket = (id: string) =>
  useQuery({ queryKey: pk.one(id), queryFn: () => apiFetch<PacketDetail>(`/api/packets/${id}`), enabled: id !== "" });

/**
 * Packet changes can change batches (and the other way round): both refetch. A new packet can be a got wish. A
 * packet's price and count price its seeds, and deleting one removes its price line: the money refetches too.
 */
function useChange<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["packets"] });
      void qc.invalidateQueries({ queryKey: ["batches"] });
      void qc.invalidateQueries({ queryKey: ["wishes"] });
      void qc.invalidateQueries({ queryKey: ["purchases"] });
      void qc.invalidateQueries({ queryKey: ["prices"] });
      invalidateMoney(qc);
    },
  });
}

export const useCreatePacket = () =>
  useChange((p: PacketInput) => apiFetch<PacketView>("/api/packets", { method: "POST", json: p }));
export const usePatchPacket = (id: string) =>
  useChange((p: PacketPatch) => apiFetch<PacketView>(`/api/packets/${id}`, { method: "PATCH", json: p }));
export const useUseUpPacket = (id: string) =>
  useChange(() => apiFetch<PacketView>(`/api/packets/${id}/use-up`, { method: "POST" }));
export const useRestorePacket = (id: string) =>
  useChange(() => apiFetch<PacketView>(`/api/packets/${id}/restore`, { method: "POST" }));
export const useDeletePacket = (id: string) =>
  useChange(() => apiFetch<{ deleted: true }>(`/api/packets/${id}`, { method: "DELETE" }));
