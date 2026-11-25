import { CARE_KINDS, type CareKind } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useOnline } from "../offline/online";
import { enqueue, type OutboxEntry, remove, update, useOutbox } from "../offline/outbox";
import { flush, useNeedsLogin } from "../offline/sender";
import { strings } from "../strings";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";

const O = strings.offline;

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * The calm line under the page head (design: offline queue): offline and how old the data is, what's waiting, what
 * didn't sync (amber) or that the queue waits for a login. Tap it for the list.
 */
export function OfflineLine() {
  const online = useOnline();
  const qc = useQueryClient();
  const outbox = useOutbox();
  const needsLogin = useNeedsLogin();
  const [open, setOpen] = useState(false);
  const failed = outbox.filter((e) => e.state === "failed").length;
  const waiting = outbox.length - failed;
  if (online && !outbox.length) return null;

  const newest = Math.max(
    0,
    ...qc
      .getQueryCache()
      .getAll()
      .map((q) => q.state.dataUpdatedAt),
  );
  const parts = failed
    ? [!online && O.offline, O.failedN(failed)]
    : needsLogin
      ? [O.logIn(waiting)]
      : [!online && (newest ? O.asOf(hhmm(newest)) : O.offline), waiting > 0 && O.waitingN(waiting)];
  const text = parts.filter(Boolean).join(" · ");
  if (!outbox.length)
    return (
      <p className="offline-line" role="status">
        <Icon name="offline" size={16} />
        <span>{text}</span>
      </p>
    );
  return (
    <>
      <button
        type="button"
        className={failed ? "offline-line offline-line-failed" : "offline-line"}
        onClick={() => setOpen(true)}
      >
        <Icon name={online ? "pending" : "offline"} size={16} />
        <span className="offline-line-text">{text}</span>
        <Icon name="forward" size={16} />
      </button>
      {open && <OutboxSheet entries={outbox} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Waiting and refused changes; a refused one is discarded, tried again or (a task done since) logged plainly. */
export function OutboxSheet({ entries, onClose }: { entries: OutboxEntry[]; onClose: () => void }) {
  const qc = useQueryClient();
  const failed = entries.filter((e) => e.state === "failed");
  const waiting = entries.filter((e) => e.state !== "failed");
  const again = async (e: OutboxEntry) => {
    await update(e.id, { state: "waiting", error: undefined, conflict: undefined });
    void flush(qc);
  };
  // A task someone else did meanwhile: keep the grower's care as a plain log of that kind, at the time they did it.
  const logAnyway = async (e: OutboxEntry) => {
    if (!e.task) return;
    await enqueue({
      id: crypto.randomUUID(),
      method: "POST",
      path: "/api/maintenance",
      // What was entered (an amount, a feed) and a custom task's text stay with it.
      body: {
        scope_type: e.task.scope_type,
        scope_id: e.task.scope_id,
        kind: e.task.kind,
        at: e.at,
        ...((e.body as { data?: unknown } | undefined)?.data ? { data: (e.body as { data: unknown }).data } : {}),
        ...(e.task.note ? { note: e.task.note } : {}),
      },
      at: e.at,
      label: e.label,
    });
    await remove(e.id);
    void flush(qc);
  };
  const plainKind = (k?: string) => !!k && k !== "reading" && (CARE_KINDS as readonly string[]).includes(k as CareKind);
  // Everything settled: nothing left to show.
  useEffect(() => {
    if (!entries.length) onClose();
  }, [entries.length, onClose]);
  if (!entries.length) return null;
  return (
    <Sheet open title={O.sheetTitle} sub={O.sheetSub} onClose={onClose} closeLabel={strings.actions.close}>
      {failed.length > 0 && (
        <>
          <h3 className="outbox-group outbox-group-failed">{O.didntSync}</h3>
          {failed.map((e) => (
            <div key={e.id} className="outbox-failed">
              <span className="outbox-label">{e.label}</span>
              <span className="muted small">{O.youDid(hhmm(Date.parse(e.at)))}</span>
              {e.error && <span className="outbox-error">{e.error}</span>}
              <div className="outbox-actions">
                <button type="button" className="button-soft" onClick={() => void remove(e.id)}>
                  {O.discard}
                </button>
                {e.conflict && plainKind(e.task?.kind) ? (
                  <button type="button" className="button-soft" onClick={() => void logAnyway(e)}>
                    {O.logAnyway}
                  </button>
                ) : (
                  <button type="button" className="button-soft" onClick={() => void again(e)}>
                    {O.tryAgain}
                  </button>
                )}
              </div>
            </div>
          ))}
        </>
      )}
      {waiting.length > 0 && (
        <>
          <h3 className="outbox-group">{O.waitingTitle}</h3>
          <ul className="outbox-list">
            {waiting.map((e) => (
              <li key={e.id}>
                <Icon name="pending" size={16} />
                <span className="outbox-label">{e.label}</span>
                <span className="muted small">{hhmm(Date.parse(e.at))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}
