import { useContext, useState } from "react";
import { Link, NavLink } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { buildVersion, newerRelease, VersionDot } from "../pages/settings/About";
import { strings } from "../strings";
import { QuickLog } from "./care/QuickLog";
import { Icon } from "./icons";
import { LogoutButton } from "./LogoutButton";
import { NAV_ITEMS, useAlertCount, useDueCount, useSafetyBadge } from "./navItems";
import { OpenSearch } from "./SearchDialog";
import { toggleNavCollapsed, useNavCollapsed } from "./sideNavState";

/** Wide-screen navigation (UI design §11.1): the app mark, Quick log, Search, the five destinations, the version. */
export function SideNav() {
  const due = useDueCount();
  const alerts = useAlertCount();
  const safetyBadge = useSafetyBadge();
  const about = useAbout().data;
  const openSearch = useContext(OpenSearch);
  const [quick, setQuick] = useState(false);
  const collapsed = useNavCollapsed();
  const toggleLabel = collapsed ? strings.navActions.expand : strings.navActions.collapse;
  const versionText = about ? (buildVersion(about) ? `v${buildVersion(about)}` : strings.about.devShort) : "";
  return (
    <nav className={collapsed ? "side-nav side-nav-collapsed" : "side-nav"} aria-label={strings.navLabel}>
      <div className="side-nav-brand">
        <span className="side-nav-mark" aria-hidden="true">
          <img src="/icons/favicon.svg" alt="" width={32} height={32} />
        </span>
        <b className="side-nav-label">{strings.appName}</b>
        <button
          type="button"
          className="side-nav-toggle"
          aria-label={toggleLabel}
          aria-expanded={!collapsed}
          title={toggleLabel}
          onClick={() => toggleNavCollapsed(collapsed)}
        >
          <Icon name="sidebar" size={18} />
        </button>
      </div>
      <button
        type="button"
        className="side-nav-quick pressable"
        title={collapsed ? strings.today.quickLog : undefined}
        onClick={() => setQuick(true)}
      >
        <Icon name="plus" size={18} />
        <span className="side-nav-label">{strings.today.quickLog}</span>
      </button>
      {openSearch && (
        <button
          type="button"
          className="side-nav-search"
          aria-label={strings.search.label}
          title={collapsed ? `${strings.search.nav} (${strings.search.shortcut})` : undefined}
          onClick={openSearch}
        >
          <Icon name="search" size={15} />
          <span className="side-nav-search-text side-nav-label">{strings.search.nav}</span>
          <kbd className="side-nav-label">{strings.search.shortcut}</kbd>
        </button>
      )}
      {NAV_ITEMS.map((item) => {
        const count = item.to === "/" ? due : item.to === "/alerts" ? alerts : 0;
        const badge = count > 0;
        const safetyDot = item.to === "/safety" && safetyBadge !== "ok" ? safetyBadge : null;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className="side-nav-item"
            aria-label={
              badge
                ? item.to === "/"
                  ? strings.today.badge(due)
                  : strings.alerts.badge(alerts)
                : safetyDot
                  ? strings.safety.navLabel(safetyDot)
                  : undefined
            }
            title={collapsed ? item.label : undefined}
          >
            <Icon name={item.icon} size={21} />
            <span className="side-nav-label">{item.label}</span>
            {badge && (
              <span className="nav-badge" data-tone={item.to === "/alerts" ? "warn" : undefined} aria-hidden="true">
                {count}
              </span>
            )}
            {safetyDot && <span className="safety-dot safety-nav-dot" data-tone={safetyDot} aria-hidden="true" />}
          </NavLink>
        );
      })}
      <NavLink to="/activity" className="side-nav-item" title={collapsed ? strings.activity.title : undefined}>
        <Icon name="history" size={20} />
        <span className="side-nav-label">{strings.activity.title}</span>
      </NavLink>
      <NavLink to="/gallery" className="side-nav-item" title={collapsed ? strings.gallery.title : undefined}>
        <Icon name="photo" size={20} />
        <span className="side-nav-label">{strings.gallery.title}</span>
      </NavLink>
      <div className="side-nav-footer">
        {about ? (
          <Link to="/settings/changelog" className="side-nav-version" title={collapsed ? versionText : undefined}>
            {collapsed && <Icon name="info" size={16} className="side-nav-version-icon" />}
            <span className="side-nav-label">{versionText}</span>
            {newerRelease(about) && <VersionDot />}
          </Link>
        ) : (
          <span />
        )}
        <LogoutButton variant="footer" collapsed={collapsed} />
      </div>
      <QuickLog open={quick} onClose={() => setQuick(false)} />
    </nav>
  );
}
