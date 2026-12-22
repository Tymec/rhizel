import type { ActivityEntry, ActivityPage, ActorType, UndoPreview, UndoResult } from "@rhizel/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, qs } from "./client";

export type ActivityFilters = { actor_type?: ActorType; place_id?: string; until?: string };

/** The activity log, newest first, a page at a time ("Show older"). */
export const useActivity = (f: ActivityFilters) =>
  useInfiniteQuery({
    queryKey: ["activity", f],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => apiFetch<ActivityPage>(`/api/activity${qs({ ...f, before: pageParam, limit: 50 })}`),
    getNextPageParam: (last) => last.next ?? undefined,
  });

/** Everything done together with one entry (a reading and the tasks it opened, an import), all pages of it. */
export const useActivityGroup = (groupId: string | null) =>
  useQuery({
    queryKey: ["activity", "group", groupId],
    queryFn: async () => {
      const entries: ActivityPage["entries"] = [];
      let before: string | undefined;
      do {
        const p: ActivityPage = await apiFetch<ActivityPage>(
          `/api/activity${qs({ group_id: groupId!, limit: 100, before })}`,
        );
        entries.push(...p.entries);
        before = p.next ?? undefined;
      } while (before);
      return entries;
    },
    enabled: groupId !== null,
  });

/** One entry, so the details stay right after an undo and can name the entry it links to. */
export const useActivityEntry = (id: string) =>
  useQuery({ queryKey: ["activity", "entry", id], queryFn: () => apiFetch<ActivityEntry>(`/api/activity/${id}`) });

/** What an undo would do; asked again every time, since anything may have changed. */
export const useUndoPreview = (id: string, all: boolean, enabled: boolean) =>
  useQuery({
    queryKey: ["activity", "undo", id, all],
    queryFn: () => apiFetch<UndoPreview>(`/api/activity/${id}/undo${all ? "?all=true" : ""}`),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });

/**
 * Plants, batches, places, care, tasks, wishes, equipment and money can all change with it, so everything refetches.
 * `onDone` runs even if the sheet was closed meanwhile.
 */
export function useUndoChange(id: string, onDone: (result: UndoResult) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { all: boolean; check: string }) =>
      apiFetch<UndoResult>(`/api/activity/${id}/undo`, { method: "POST", json: input }),
    onSuccess: onDone,
    onSettled: () => void qc.invalidateQueries(),
  });
}
