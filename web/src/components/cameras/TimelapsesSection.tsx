import { useTimelapses } from "../../api/cameraQueries";
import { strings } from "../../strings";
import { Card, Row } from "../kit";

const S = strings.cameras.timelapse;

/** The Gallery's way to the timelapses; nothing at all until a camera has pictures. */
export function TimelapsesSection() {
  const list = useTimelapses(true).data?.timelapses ?? [];
  if (list.length === 0) return null;
  return (
    <section className="stack-tight" aria-label={S.many}>
      <h2 className="step-h">{S.many}</h2>
      <Card>
        {list.map((t) => (
          <Row
            key={t.equipment_id}
            to={`/equipment/${t.equipment_id}/timelapse`}
            lead={<img className="cam-tl-thumb" src={t.latest.url} alt="" loading="lazy" />}
            title={t.name}
            sub={S.since(t.count, t.first_at)}
            chevron
          />
        ))}
      </Card>
    </section>
  );
}
