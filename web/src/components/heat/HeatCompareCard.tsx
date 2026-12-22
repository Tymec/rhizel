import { HEAT_COMPARE_MIN, type HeatComparison, type HeatGroup } from "@rhizel/shared";
import { Link } from "react-router";
import { strings } from "../../strings";
import { Card } from "../kit";

const S = strings.heat.compare;

/** Whether there is anything at all to say about this plant kind. */
export const hasHeatComparison = (c: HeatComparison) =>
  c.on_heat.batches + c.no_heat.batches + c.left_out.part + c.left_out.not_known + c.left_out.not_counted > 0;

/** One side. Counts lead; the bar and percent come only once there is enough on both sides. */
function Side({ label, g, enough }: { label: string; g: HeatGroup; enough: boolean }) {
  return (
    <div className="cost-row">
      <div className="cost-rl">
        <span>{label}</span>
        <strong className="tabular">{g.sown > 0 ? S.sprouted(g.sprouted, g.sown) : S.none}</strong>
      </div>
      {enough && g.rate !== null && (
        <>
          <div className="cost-bar" aria-hidden="true">
            <i style={{ width: `${Math.round(g.rate * 100)}%` }} />
          </div>
          <span className="muted small tabular">
            {S.rate(
              strings.propagation.percent(g.rate),
              g.days_to_first_sprout === null ? null : Math.round(g.days_to_first_sprout),
            )}
          </span>
        </>
      )}
    </div>
  );
}

/** A plant kind's batches with and without heat, side by side. It never says heat helps. */
export function HeatCompareCard({
  compare: c,
  kind,
  link,
}: {
  compare: HeatComparison;
  /** The plant kind's name. */
  kind: string;
  /** A link to the plant kind's page, where the same comparison stands. */
  link?: boolean;
}) {
  const left = c.left_out;
  const notCompared = [
    left.part > 0 ? S.part(left.part) : null,
    left.not_known > 0 ? S.notKnown(left.not_known) : null,
    left.not_counted > 0 ? S.notCounted(left.not_counted) : null,
  ].filter((x) => x !== null);
  const wholeRoom = c.on_heat.whole_room + c.no_heat.whole_room;
  return (
    <section className="stack-tight" aria-label={S.title(kind)}>
      <div className="section-h">
        <h2>{S.title(kind)}</h2>
        {link && (
          <Link className="link-button" to={`/settings/species/${c.species_id}`}>
            {S.all(kind.toLowerCase())}
          </Link>
        )}
      </div>
      <Card pad className="costs-card">
        <div className="costs-bars">
          {!c.enough && <strong>{S.tooFew}</strong>}
          <Side label={S.onHeat(c.on_heat.batches)} g={c.on_heat} enough={c.enough} />
          <Side label={S.noHeat(c.no_heat.batches)} g={c.no_heat} enough={c.enough} />
        </div>
        {!c.enough && <p className="muted small">{S.minimum(HEAT_COMPARE_MIN.batches, HEAT_COMPARE_MIN.seeds)}</p>}
        {notCompared.length > 0 && <p className="muted small">{S.leftOut(notCompared)}</p>}
        {wholeRoom > 0 && <p className="muted small">{S.wholeRoom(wholeRoom)}</p>}
        {c.enough && <p className="muted small">{S.caveat}</p>}
      </Card>
    </section>
  );
}
