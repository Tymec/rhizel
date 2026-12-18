import type { EquipmentDetail } from "@rhizel/shared";
import { useDeviceReadings } from "../../components/external/useDeviceReadings";
import { Card } from "../../components/kit";
import { ChartView } from "../../components/sensors/ChartView";
import { strings } from "../../strings";

const W = strings.external.plug;

/** What its plug measures: a chart of the watts, shown only when a device reads them on this equipment. */
export function WattsCard({ e }: { e: EquipmentDetail }) {
  const has = useDeviceReadings("equipment", e.id).some((p) => p.reading.metric === "watts");
  if (!has) return null;
  return (
    <section className="stack-tight" aria-label={W.watts}>
      <div className="section-h">
        <h2>{W.watts}</h2>
      </div>
      <Card pad>
        <ChartView source={{ env: { type: "equipment", id: e.id }, env_metric: "watts", label: W.watts, unit: "W" }} />
      </Card>
    </section>
  );
}
