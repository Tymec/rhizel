import type { ActivityPage, ActorType } from "@hydrocore/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { apiFetch } from "./client";

export type ActivityFilters = { actor_type?: ActorType; place_id?: string; until?: string };

const qs = (f: Record<string, string | number | undefined>) =>
  Object.entries(f)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

/** The activity log, newest first, a page at a time ("Show older"). */
export const useActivity = (f: ActivityFilters) =>
  useInfiniteQuery({
    queryKey: ["activity", f],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => apiFetch<ActivityPage>(`/api/activity?${qs({ ...f, before: pageParam, limit: 50 })}`),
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
          `/api/activity?${qs({ group_id: groupId!, limit: 100, before })}`,
        );
        entries.push(...p.entries);
        before = p.next ?? undefined;
      } while (before);
      return entries;
    },
    enabled: groupId !== null,
  });
