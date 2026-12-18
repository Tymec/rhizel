import type { EquipmentDetail } from "@rhizel/shared";
import { Card } from "../../components/kit";
import { shown, useExtras } from "../../extras";
import { formatMoney, useShownCurrency } from "../../money";
import { strings } from "../../strings";

const P = strings.gear.page;

/** Its electricity this month; hidden when the Costs extra is off or it has no cost. */
export function ThisMonthCard({ e }: { e: EquipmentDetail }) {
  const extras = useExtras();
  const currency = useShownCurrency();
  if (!shown(extras, "costs") || e.month_kwh === null || e.month_cost_minor === null) return null;
  const perDay = e.used_watts !== null && e.hours_per_day !== null ? (e.used_watts * e.hours_per_day) / 1000 : null;
  return (
    <section className="stack-tight" aria-label={P.thisMonth}>
      <div className="section-h">
        <h2>{P.thisMonth}</h2>
      </div>
      <Card pad>
        {perDay !== null && <b>{P.perDay(Math.round(perDay * 100) / 100)}</b>}
        {e.month_metered && (
          <p className="muted small">
            {e.month_metered.estimated_days > 0
              ? strings.external.plug.month.someEstimated(e.month_metered.estimated_days, e.month_metered.days)
              : strings.external.plug.month.allMetered}
          </p>
        )}
        <p className="muted small">
          {P.soFar(Math.round(e.month_kwh * 10) / 10, formatMoney(e.month_cost_minor, currency))}
        </p>
      </Card>
    </section>
  );
}
