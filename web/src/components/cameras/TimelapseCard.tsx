import { useSetTimelapse, useTimelapse } from "../../api/cameraQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { Card, Row } from "../kit";
import { errorText, loadErrorText } from "../SaveForm";
import { TimelapseSwitch } from "./TimelapseSwitch";

const S = strings.cameras.timelapse;

/** The camera page's timelapse: the switch, what it takes and when, and the way to its pictures. */
export function TimelapseCard({ id, on, stopped }: { id: string; on: boolean; stopped: boolean }) {
  const summary = useTimelapse(id);
  const set = useSingleFlight(useSetTimelapse(id));
  const online = useOnline();
  const t = summary.data;
  const n = t?.count ?? 0;
  // A camera that isn't in use is only read: with nothing kept there is nothing to say.
  if (stopped && n === 0) return null;
  // The switch shows what was asked for while it is on its way.
  const shown = set.isPending && set.variables !== undefined ? set.variables : on;
  const line = !shown && n > 0 ? S.kept(n) : n > 0 && t?.first_at ? `${S.line} · ${S.since(n, t.first_at)}` : S.line;
  const when = t && shown ? [S.hours(t.lights), t.next_at ? S.next(t.next_at) : ""].filter(Boolean).join(" ") : "";
  return (
    <section className="stack-tight" aria-label={S.title}>
      <div className="section-h">
        <h2>{S.title}</h2>
      </div>
      <Card>
        {stopped ? (
          <p className="cam-card-pad">{S.unused(n)}</p>
        ) : (
          <TimelapseSwitch on={shown} line={line} onChange={set.mutate} disabled={!online || set.isPending} />
        )}
        {!stopped && when && <p className="muted small cam-tl-when">{when}</p>}
        {(shown || n > 0) && <Row to={`/equipment/${id}/timelapse`} title={S.watch} chevron />}
        {(set.error || summary.error) && (
          <p className="form-error cam-card-pad" role="alert">
            {set.error ? errorText(set.error) : loadErrorText(summary.error)}
          </p>
        )}
      </Card>
    </section>
  );
}
