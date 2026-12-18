import { Link } from "react-router";
import { strings } from "../../strings";
import { agoText, quietText } from "../external/externalWords";
import { useDeviceReadings } from "../external/useDeviceReadings";
import { Icon } from "../icons";
import type { ChartSource } from "./ChartView";

const V = strings.external.values;

/** Under a place's chart: which device the line comes from, and a note when it has gone quiet. */
export function EnvSource({ source }: { source: Extract<ChartSource, { env: unknown }> }) {
  const list = useDeviceReadings(source.env.type, source.env.id);
  const hit = list.find((p) => p.reading.metric === source.env_metric);
  if (!hit) return null;
  const { reading, device, stale } = hit;
  const at = reading.last_at ?? device.last_at;
  return (
    <div className="env-source">
      <span className="muted small">{V.comesFrom}</span>
      <Link to="/settings/devices" className="kit-row env-source-row">
        <span className={`ext-dot ext-dot-${stale ? "warn" : "ok"}`} aria-hidden="true" />
        <span className="kit-row-main">
          <span className="kit-row-title ellipsis">{device.name}</span>
          <span className="kit-row-sub">{at ? V.deviceRow(agoText(at)) : V.externalDevice}</span>
        </span>
        <Icon name="forward" size={18} />
      </Link>
      {stale && at && <p className="muted small">{V.quietSource(quietText(at))}</p>}
    </div>
  );
}
