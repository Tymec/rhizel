import { strings } from "../../strings";
import { Sheet } from "../Sheet";
import { type ChartSource, ChartView, sourceLabel } from "./ChartView";

/** A value's chart on a phone: a sheet (M5a design §4). */
export function ChartSheet({
  source,
  sub,
  onClose,
}: {
  source: ChartSource | null;
  sub?: string;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={source !== null}
      title={source ? sourceLabel(source) : ""}
      sub={sub}
      onClose={onClose}
      size="wide"
      closeLabel={strings.chart.close}
    >
      {source && <ChartView source={source} />}
    </Sheet>
  );
}
