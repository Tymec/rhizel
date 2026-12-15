import type { HeatedBy } from "@rhizel/shared";
import { strings } from "../strings";
import { Icon } from "./icons";

/** A muted pill with a flame: "Heated · 27 °C", or "Heated" with no set point. Nothing without a heater. */
export function HeatedBadge({ heated }: { heated: HeatedBy | null | undefined }) {
  if (!heated) return null;
  const label = strings.heated.heater(heated.name, heated.probe_c);
  return (
    <span className="heated-badge" role="img" title={label} aria-label={label}>
      <Icon name="flame" size={13} />
      {heated.setpoint_c === null ? strings.heated.badge : strings.heated.badgeAt(heated.setpoint_c)}
    </span>
  );
}
