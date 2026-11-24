import { useState } from "react";
import { Link, NavLink } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { newerRelease, VersionDot } from "../pages/settings/About";
import { strings } from "../strings";
import { QuickLog } from "./care/QuickLog";
import { Icon } from "./icons";
import { NAV_ITEMS, useDueCount } from "./navItems";

/** Wide-screen navigation (UI design §11.1): the app mark, Quick log, the five destinations, the version. */
export function SideNav() {
  const due = useDueCount();
  const about = useAbout().data;
  const [quick, setQuick] = useState(false);
  return (
    <nav className="side-nav" aria-label="Main">
      <div className="side-nav-brand">
        <span className="side-nav-mark" aria-hidden="true">
          <img src="/icons/favicon.svg" alt="" width={34} height={34} />
        </span>
        <b>{strings.appName}</b>
      </div>
      <button type="button" className="side-nav-quick pressable" onClick={() => setQuick(true)}>
        <Icon name="plus" size={18} />
        {strings.today.quickLog}
      </button>
      {NAV_ITEMS.map((item) => {
        const badge = item.to === "/" && due > 0;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className="side-nav-item"
            aria-label={badge ? strings.today.badge(due) : undefined}
          >
            <Icon name={item.icon} size={21} />
            <span>{item.label}</span>
            {badge && (
              <span className="nav-badge" aria-hidden="true">
                {due}
              </span>
            )}
          </NavLink>
        );
      })}
      <NavLink to="/activity" className="side-nav-item side-nav-bottom">
        <Icon name="history" size={21} />
        <span>{strings.activity.title}</span>
      </NavLink>
      {about && (
        <Link to="/settings/changelog" className="side-nav-version">
          {about.version === "dev" ? strings.about.dev : `v${about.version}`}
          {newerRelease(about) && <VersionDot />}
        </Link>
      )}
      <QuickLog open={quick} onClose={() => setQuick(false)} />
    </nav>
  );
}
