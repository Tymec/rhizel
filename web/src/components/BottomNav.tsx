import { NavLink } from "react-router";
import { strings } from "../strings";
import { Icon } from "./icons";
import { NAV_ITEMS, useDueCount } from "./navItems";

export function BottomNav() {
  const due = useDueCount();
  return (
    <nav className="bottom-nav" aria-label="Main">
      {NAV_ITEMS.filter((item) => item.phone !== false).map((item) => {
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
      })}
    </nav>
  );
}
