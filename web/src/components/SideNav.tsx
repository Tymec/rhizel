import { useContext, useState } from "react";
import { Link, NavLink } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { buildVersion, newerRelease, VersionDot } from "../pages/settings/About";
import { strings } from "../strings";
import { QuickLog } from "./care/QuickLog";
import { Icon } from "./icons";
import { LogoutButton } from "./LogoutButton";
import { NAV_ITEMS, useAlertCount, useDueCount } from "./navItems";
import { OpenSearch } from "./SearchDialog";

/** Wide-screen navigation (UI design §11.1): the app mark, Quick log, Search, the five destinations, the version. */
export function SideNav() {
  const due = useDueCount();
  const alerts = useAlertCount();
  const about = useAbout().data;
  const openSearch = useContext(OpenSearch);
  const [quick, setQuick] = useState(false);
  return (
    <nav className="side-nav" aria-label="Main">
      <div className="side-nav-brand">
        <span className="side-nav-mark" aria-hidden="true">
          <img src="/icons/favicon.svg" alt="" width={32} height={32} />
        </span>
        <b>{strings.appName}</b>
      </div>
      <button type="button" className="side-nav-quick pressable" onClick={() => setQuick(true)}>
        <Icon name="plus" size={18} />
        {strings.today.quickLog}
      </button>
      {openSearch && (
        <button type="button" className="side-nav-search" aria-label={strings.search.label} onClick={openSearch}>
          <Icon name="search" size={15} />
          <span className="side-nav-search-text">{strings.search.nav}</span>
          <kbd>{strings.search.shortcut}</kbd>
        </button>
      )}
      {NAV_ITEMS.map((item) => {
        const count = item.to === "/" ? due : item.to === "/alerts" ? alerts : 0;
        const badge = count > 0;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className="side-nav-item"
            aria-label={badge ? (item.to === "/" ? strings.today.badge(due) : strings.alerts.badge(alerts)) : undefined}
          >
            <Icon name={item.icon} size={21} />
            <span>{item.label}</span>
            {badge && (
              <span className="nav-badge" data-tone={item.to === "/alerts" ? "warn" : undefined} aria-hidden="true">
                {count}
              </span>
            )}
          </NavLink>
        );
      })}
      <NavLink to="/activity" className="side-nav-item">
        <Icon name="history" size={20} />
        <span>{strings.activity.title}</span>
      </NavLink>
      <div className="side-nav-footer">
        {about ? (
          <Link to="/settings/changelog" className="side-nav-version">
            {buildVersion(about) ? `v${buildVersion(about)}` : strings.about.devShort}
            {newerRelease(about) && <VersionDot />}
          </Link>
        ) : (
          <span />
        )}
        <LogoutButton variant="footer" />
      </div>
      <QuickLog open={quick} onClose={() => setQuick(false)} />
    </nav>
  );
}
