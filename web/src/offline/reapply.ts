import type { TaskView, TimelineEvent } from "@rhizel/shared";
import type { QueryClient } from "@tanstack/react-query";
import { current, onOutboxChange } from "./outbox";

const isEvent = (x: unknown): x is TimelineEvent =>
  typeof x === "object" && x !== null && typeof (x as TimelineEvent).id === "string" && "kind" in x;

/**
 * Keeps the optimistic view in step with the outbox (design: offline queue): whenever a list comes back from the
 * server or the outbox changes, tasks with an action waiting stay off the task lists, waiting entries keep their
 * "waiting to sync" place on their timeline, and the marks of entries that synced, failed or were discarded go.
 */
export function reapply(qc: QueryClient): void {
  const open = current().filter((e) => e.state !== "failed");
  const hidden = new Set(open.map((e) => e.hides).filter(Boolean));
  const wanted = new Map(open.filter((e) => e.placeholder).map((e) => [`queued:${e.id}`, e.placeholder!]));

  if (hidden.size)
    for (const [key, data] of qc.getQueriesData<TaskView[]>({ queryKey: ["tasks"] }))
      if (data?.some((t) => hidden.has(t.id)))
        qc.setQueryData(
          key,
          data.filter((t) => !hidden.has(t.id)),
        );

  for (const q of qc.getQueryCache().getAll()) {
    const data = q.state.data;
    if (!Array.isArray(data)) continue;
    const stale = data.filter((x) => isEvent(x) && x.id.startsWith("queued:") && !wanted.has(x.id));
    if (stale.length)
      qc.setQueryData(
        q.queryKey,
        data.filter((x) => !stale.includes(x)),
      );
  }
  for (const [id, p] of wanted) {
    const data = qc.getQueryData<TimelineEvent[]>(p.key);
    if (Array.isArray(data) && !data.some((x) => x.id === id)) qc.setQueryData(p.key, [{ ...p.event, id }, ...data]);
  }
}

export function startReapply(qc: QueryClient): () => void {
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    try {
      reapply(qc);
    } finally {
      busy = false;
    }
  };
  const offCache = qc.getQueryCache().subscribe((ev) => {
    if (ev.type === "updated" && ev.action.type === "success") run();
  });
  const offOutbox = onOutboxChange(run);
  run();
  return () => {
    offCache();
    offOutbox();
  };
}
