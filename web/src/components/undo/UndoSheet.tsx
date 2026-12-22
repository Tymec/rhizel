import type { UndoLine, UndoRef } from "@rhizel/shared";
import { Link } from "react-router";
import { useUndoChange, useUndoPreview } from "../../api/activityQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { targetPath } from "../activityWords";
import { errorText, loadErrorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { useToast } from "../Toast";

const T = strings.activity.undo;

/** The check before an undo: what changes back, what stays, what can't and what to do about it. */
export function UndoSheet({
  id,
  all,
  sub,
  onClose,
  onDone,
}: {
  id: string;
  all: boolean;
  sub: string;
  onClose: () => void;
  /** Called after the undo went through, before the sheet closes. */
  onDone?: () => void;
}) {
  const toast = useToast();
  const online = useOnline();
  const wide = useWide();
  const undo = useSingleFlight(
    useUndoChange(id, (r) => {
      toast.show(T.done(r.entries.length));
      onDone?.();
      onClose();
    }),
  );
  // Not while undoing: the refetch of everything would check a change that is already undone.
  const preview = useUndoPreview(id, all, !undo.isPending && !undo.isSuccess);
  const p = preview.data;
  const several = (p?.parts.length ?? 0) > 1;
  const blocked = p?.parts.filter((part) => part.blocked) ?? [];
  // Nothing can go back for one reason only: the refusal says it, once.
  const refusedOnce = !!p?.refusal && !several;
  const title = p?.refusal ? T.refused : all && several ? T.titleAll(p!.parts.length) : T.title;
  const confirm = () =>
    p && undo.mutate({ all, check: p.check }, { onError: () => void preview.refetch({ cancelRefetch: false }) });

  return (
    <Sheet
      open
      title={title}
      sub={<span className="activity-sub">{sub}</span>}
      onClose={onClose}
      closeLabel={p?.refusal ? strings.actions.close : undefined}
    >
      <div className="activity-entry">
        {undo.error && (
          <p className="form-error" role="alert">
            {errorText(undo.error)}
          </p>
        )}
        {!p ? (
          preview.isError ? (
            <p className="form-error" role="alert">
              {loadErrorText(preview.error)}
            </p>
          ) : (
            online && <p className="muted small">{strings.loading}</p>
          )
        ) : (
          <>
            {p.refusal && (several || refusedOnce) && (
              <div className="activity-note">
                <p>{p.refusal.why}</p>
                {p.refusal.next && <p>{p.refusal.next}</p>}
              </div>
            )}
            {p.refusal?.open && !several && <OpenLink to={p.refusal.open} />}
            <Lines title={T.changes} lines={p.changes} />
            <Lines title={T.stays} lines={p.stays} />
            {!refusedOnce && blocked.length > 0 && (
              <section className="activity-block">
                <h3 className="field-label">{T.blocked}</h3>
                {blocked.map((part) => (
                  <div key={part.entry_id} className="activity-block">
                    <div className="activity-note">
                      <p>
                        <b>{T.part(part.action, part.target?.label ?? "")}</b>
                      </p>
                      <p>{part.blocked!.why}</p>
                      {part.blocked!.next && <p className="muted">{part.blocked!.next}</p>}
                    </div>
                    {part.blocked!.open && <OpenLink to={part.blocked!.open} />}
                  </div>
                ))}
              </section>
            )}
          </>
        )}
        {!online && <p className="muted small">{strings.offline.needsConnection}</p>}
      </div>
      {!p?.refusal && (
        <SheetFooter>
          {wide && (
            <button type="button" className="button-outline" onClick={onClose}>
              {strings.actions.cancel}
            </button>
          )}
          <button
            type="button"
            className="button-main"
            disabled={!online || !p || preview.isFetching || undo.isPending}
            onClick={confirm}
          >
            {all && several ? T.confirmSome(p!.can) : T.confirm}
          </button>
        </SheetFooter>
      )}
    </Sheet>
  );
}

function Lines({ title, lines }: { title: string; lines: UndoLine[] }) {
  if (!lines.length) return null;
  return (
    <section className="activity-block">
      <h3 className="field-label">{title}</h3>
      <div className="activity-note">
        {lines.map((l) => (
          <div key={`${l.text}|${l.detail ?? ""}`}>
            <p>{l.text}</p>
            {l.detail && <p className="muted small">{l.detail}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

function OpenLink({ to }: { to: UndoRef }) {
  const path = targetPath(to);
  if (!path) return null;
  return (
    <Link className="button-soft activity-open" to={path}>
      {strings.activity.open(to.label)}
    </Link>
  );
}
