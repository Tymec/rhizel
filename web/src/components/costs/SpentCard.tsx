import { Link } from "react-router";
import { useCostSummary } from "../../api/costQueries";
import { formatMoney } from "../../money";
import { strings } from "../../strings";
import { Icon } from "../icons";

/** Today's "Spent this month" card. Hidden until there is a purchase, counted equipment or harvest value, ever. */
export function SpentCard() {
  const life = useCostSummary({ preset: "all" });
  const month = useCostSummary({ preset: "this_month" });
  const l = life.data;
  if (life.isPending || month.isPending) return <span className="skel skel-spent" aria-hidden="true" />;
  if (!l || !month.data) return null;
  if (!(l.bought_minor > 0 || l.kwh > 0 || l.grown_minor > 0)) return null;
  const m = month.data;
  return (
    <Link to="/costs" className="spent-card pressable">
      <span className="spent-card-col">
        <span className="cost-lab">{strings.costs.spentThisMonth}</span>
        <span className="cost-mid tabular">{formatMoney(m.spent_minor, m.currency)}</span>
      </span>
      <span className="spent-card-end">
        <span className="spent-card-col">
          <span className="cost-lab">{strings.costs.grown}</span>
          <span className="cost-mid tabular money-in">{formatMoney(m.grown_minor, m.currency)}</span>
        </span>
        <Icon name="forward" size={18} />
      </span>
    </Link>
  );
}
