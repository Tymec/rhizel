import type { BatchHeat, HeatSpan } from "@rhizel/shared";
import { strings } from "../../strings";
import { shortDay } from "../care/careWords";
import { Card, Row } from "../kit";

const S = strings.heat.batch;

const spanSub = (s: HeatSpan) => {
  const when =
    s.to === null
      ? S.since(shortDay(s.from))
      : shortDay(s.from) === shortDay(s.to)
        ? shortDay(s.from)
        : S.range(shortDay(s.from), shortDay(s.to));
  return [when, s.name !== null && s.setpoint_c !== null ? `${s.setpoint_c} °C` : null].filter(Boolean).join(" · ");
};

/** The first sprout, and whether the days up to it were on heat. */
function sproutLine(heat: BatchHeat, after: number | null) {
  const u = heat.until_sprout;
  if (!u?.sprouted_on || after === null) return null;
  if (u.days_on_heat === u.days) return S.sproutOn(after);
  return u.days_on_heat === 0 ? S.sproutOff(after) : S.sproutPart(after, u.days_on_heat, u.days);
}

/** Where a seed batch's days were spent: on which mat or off heat, or that the app can't know. */
export function BatchHeatCard({ heat, daysToSprout }: { heat: BatchHeat; daysToSprout: number | null }) {
  const unknown = heat.class === "not_known";
  const sprout = unknown ? null : sproutLine(heat, daysToSprout);
  return (
    <section className="stack-tight heat-spans" aria-label={S.title}>
      <div className="section-h">
        <h2>{S.title}</h2>
        {!unknown && heat.days_on_heat !== null && (
          <span className="muted small tabular">{S.days(heat.days_on_heat, heat.days)}</span>
        )}
      </div>
      <Card>
        {unknown && <Row title={S.notKnown} sub={S.notKnownSub} />}
        {heat.spans.map((s) => (
          <Row
            key={`${s.from}:${s.equipment_id}`}
            title={s.name === null ? S.off : S.on(s.name)}
            sub={spanSub(s)}
            side={<span className="tabular">{S.spanDays(s.days)}</span>}
          />
        ))}
      </Card>
      {sprout && <p className="muted small">{sprout}</p>}
      {heat.whole_room.length > 0 && <p className="muted small">{S.wholeRoom(heat.whole_room.map((h) => h.name))}</p>}
    </section>
  );
}
