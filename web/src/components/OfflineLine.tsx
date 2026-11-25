import { useQueryClient } from "@tanstack/react-query";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { Icon } from "./icons";

const O = strings.offline;

/** "14:02": when the newest data on screen was loaded. */
function asOf(times: number[]): string | null {
  const newest = Math.max(0, ...times);
  if (!newest) return null;
  const d = new Date(newest);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** A calm line under the page head while offline (design: offline queue). */
export function OfflineLine() {
  const online = useOnline();
  const qc = useQueryClient();
  if (online) return null;
  const when = asOf(
    qc
      .getQueryCache()
      .getAll()
      .map((q) => q.state.dataUpdatedAt),
  );
  return (
    <p className="offline-line" role="status">
      <Icon name="offline" size={16} />
      <span>{when ? O.asOf(when) : O.offline}</span>
    </p>
  );
}
