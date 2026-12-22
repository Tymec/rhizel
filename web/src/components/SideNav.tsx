import { useContext, useState } from "react";
import { NavLink } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { useLocations, usePlants } from "../api/queries";
import { newerRelease, VersionDot } from "../pages/settings/About";
import { strings } from "../strings";
import { AwaySheet } from "./care/AwaySheet";
import { QuickLog } from "./care/QuickLog";
import { Icon } from "./icons";
import { LogoutButton } from "./LogoutButton";
import { type NavItem, useAlertCount, useDueCount, useNavModel, useSafetyBadge } from "./navItems";
import { OpenSearch } from "./SearchDialog";
import { toggleNavCollapsed, useNavCollapsed } from "./sideNavState";

/** Wide-screen navigation (UI design §11.1): the app mark, Quick log, Search, the five destinations, the version. */
export function SideNav() {
  const due = useDueCount();
  const alerts = useAlertCount();
  const safetyBadge = useSafetyBadge();
  const nav = useNavModel();
  const about = useAbout().data;
  const hasRoom = (useLocations().data?.length ?? 0) > 0;
  const hasPlant = (usePlants().data?.length ?? 0) > 0;
  const openSearch = useContext(OpenSearch);
  const [quick, setQuick] = useState(false);
  const [away, setAway] = useState(false);
  const collapsed = useNavCollapsed();
  const toggleLabel = collapsed ? strings.navActions.expand : strings.navActions.collapse;
  const navLink = (item: NavItem) => {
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
        <Icon name={item.icon} size={item.to === "/" || item.to === "/plants" ? 21 : 20} />
        <span className="side-nav-label">{item.label}</span>
        {badge && (
          <span className="nav-badge" data-tone={item.to === "/alerts" ? "warn" : undefined} aria-hidden="true">
            {count}
          </span>
        )}
        {safetyDot && <span className="safety-dot safety-nav-dot" data-tone={safetyDot} aria-hidden="true" />}
      </NavLink>
    );
  };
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
      {hasRoom && (
        <button
          type="button"
          className="side-nav-quick pressable"
          title={collapsed ? strings.today.quickLog : undefined}
          onClick={() => setQuick(true)}
        >
          <Icon name="plus" size={18} />
          <span className="side-nav-label">{strings.today.quickLog}</span>
        </button>
      )}
      {openSearch && (hasRoom || hasPlant) && (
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
      {[...nav.places, ...nav.risen].map((item) => navLink(item))}
      <div className="side-nav-group" aria-hidden={collapsed || undefined}>
        {strings.more.moreGroup}
      </div>
      <div className="side-nav-divider" aria-hidden="true" />
      {nav.more.map((item) => navLink(item))}
      <button
        type="button"
        className="side-nav-item"
        title={collapsed ? strings.away.title : undefined}
        onClick={() => setAway(true)}
      >
        <Icon name="calendar" size={20} />
        <span className="side-nav-label">{strings.away.title}</span>
      </button>
      <div className="side-nav-footer">
        <NavLink
          to="/settings"
          className="side-nav-settings"
          title={collapsed ? strings.nav.settings : undefined}
          aria-label={
            collapsed && about && newerRelease(about) ? `${strings.nav.settings}, ${strings.about.newer}` : undefined
          }
        >
          <Icon name="settings" size={17} />
          <span className="side-nav-label">{strings.nav.settings}</span>
          {about && newerRelease(about) && <VersionDot />}
        </NavLink>
        <LogoutButton variant="footer" collapsed={collapsed} />
      </div>
      <QuickLog open={quick} onClose={() => setQuick(false)} />
      <AwaySheet open={away} onClose={() => setAway(false)} />
    </nav>
  );
}
