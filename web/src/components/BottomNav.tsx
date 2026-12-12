import { useState } from "react";
import { Link, NavLink } from "react-router";
import { strings } from "../strings";
import { QuickLog } from "./care/QuickLog";
import { Icon } from "./icons";
import { type NavItem, PLACES, useDueCount, useNavModel, useSafetyBadge } from "./navItems";

const PHONE_LEFT = PLACES.slice(0, 2); // Today, Plants
const PHONE_RIGHT = PLACES.slice(2, 4); // Spaces, Propagate

/**
 * Compact shield button for phone tab headers with pulsing --danger / --warn status dot (M5c §4). Only while Safety is
 * pinned: a node moves water, or Safety is in use and not all good, or an emergency (spec 06 beats decluttering).
 */
export function PhoneSafetyLink() {
  const badge = useSafetyBadge();
  const { safetyPinned } = useNavModel();
  if (!safetyPinned) return null;
  return (
    <Link
      to="/safety"
      className="icon-button phone-safety-btn"
      data-tone={badge !== "ok" ? badge : undefined}
      aria-label={badge === "ok" ? strings.safety.nav : strings.safety.navLabel(badge)}
    >
      <Icon name="shield" size={20} />
      {badge !== "ok" && <span className="safety-pip" data-tone={badge} aria-hidden="true" />}
    </Link>
  );
}

export function BottomNav() {
  const due = useDueCount();
  const [quick, setQuick] = useState(false);
  const renderItem = (item: NavItem) => {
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
