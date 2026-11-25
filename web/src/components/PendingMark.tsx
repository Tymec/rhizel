import { strings } from "../strings";
import { Icon } from "./icons";

/** A change made offline that hasn't reached the server yet (design: offline queue). */
export function PendingMark() {
  return (
    <span className="pending-mark">
      <Icon name="pending" size={13} />
      {strings.offline.waiting}
    </span>
  );
}
