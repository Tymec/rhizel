import { useState } from "react";
import { Link, NavLink } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { newerRelease, VersionDot } from "../pages/settings/About";
import { strings } from "../strings";
import { QuickLog } from "./care/QuickLog";
import { Icon } from "./icons";
import { NAV_ITEMS, useDueCount, useSafetyBadge } from "./navItems";

const PHONE_ITEMS = NAV_ITEMS.filter((i) => i.phone !== false);
const PHONE_LEFT = PHONE_ITEMS.slice(0, 2); // Today, Plants
const PHONE_RIGHT = PHONE_ITEMS.slice(2, 4); // Places, Propagate

/** Compact shield button for phone tab headers with pulsing --danger / --warn status dot (M5c §4). */
export function PhoneSafetyLink() {
  const badge = useSafetyBadge();
  return (
    <Link
      to="/safety"
      className="icon-button phone-safety-btn"
      data-tone={badge !== "ok" ? badge : undefined}
      aria-label={
        badge === "danger"
          ? `${strings.safety.nav} (emergency)`
          : badge === "warn"
            ? `${strings.safety.nav} (attention needed)`
            : strings.safety.nav
      }
    >
      <Icon name="shield" size={20} />
      {badge !== "ok" && <span className="safety-pip" data-tone={badge} aria-hidden="true" />}
    </Link>
  );
}

/** Compact settings button for phone tab headers (Settings moved out of the bottom bar to fit the central + button). */
export function PhoneSettingsLink() {
  const about = useAbout().data;
  return (
    <Link to="/settings" className="icon-button phone-settings-btn" aria-label={strings.nav.settings}>
      <Icon name="settings" size={20} />
      {about && newerRelease(about) && <VersionDot />}
    </Link>
  );
}

export function BottomNav() {
  const due = useDueCount();
  const [quick, setQuick] = useState(false);
  const renderItem = (item: (typeof NAV_ITEMS)[number]) => {
    const badge = item.to === "/" && due > 0;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        className="bottom-nav-item"
        aria-label={badge ? strings.today.badge(due) : undefined}
      >
        <Icon name={item.icon} />
        <span>{item.label}</span>
        {badge && (
          <span className="nav-badge" aria-hidden="true">
            {due}
          </span>
        )}
      </NavLink>
    );
  };
  return (
    <>
      <nav className="bottom-nav" aria-label={strings.navLabel}>
        {PHONE_LEFT.map(renderItem)}
        <div className="bottom-nav-plus-wrap">
          <button
            type="button"
            className="bottom-nav-plus pressable"
            aria-label={strings.today.quickLog}
            onClick={() => setQuick(true)}
          >
            <Icon name="plus" size={24} />
          </button>
        </div>
        {PHONE_RIGHT.map(renderItem)}
      </nav>
      <QuickLog open={quick} onClose={() => setQuick(false)} />
    </>
  );
}
