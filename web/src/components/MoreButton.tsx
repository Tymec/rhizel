import { Link, useLocation } from "react-router";
import { VersionDot } from "../pages/settings/About";
import { strings } from "../strings";
import { Icon } from "./icons";
import { useAlertCount, useNavModel } from "./navItems";

/** The one button in a phone tab header: opens More. Carries one mark by priority: alert count or new release. */
export function MoreButton() {
  const alerts = useAlertCount();
  const { moreMark } = useNavModel();
  // More's back link returns to the tab it was opened from.
  const here = useLocation().pathname;
  return (
    <Link
      to="/more"
      state={{ from: here }}
      className="icon-button phone-settings-btn"
      aria-label={strings.more.buttonLabel(alerts)}
    >
      <Icon name="more" size={20} />
      {moreMark === "alerts" && (
        <span className="nav-badge" data-tone="warn" aria-hidden="true">
          {alerts}
        </span>
      )}
      {moreMark === "version" && <VersionDot />}
    </Link>
  );
}
