import { NavLink } from "react-router";
import { strings } from "../strings";

const ITEMS = [
  { to: "/", label: strings.nav.today, icon: "☀", end: true },
  { to: "/plants", label: strings.nav.plants, icon: "🌱", end: false },
  { to: "/places", label: strings.nav.places, icon: "▦", end: false },
  { to: "/propagation", label: strings.nav.propagation, icon: "◔", end: false },
  { to: "/settings", label: strings.nav.settings, icon: "⚙", end: false },
] as const;

export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Main">
      {ITEMS.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className="bottom-nav-item">
          <span className="bottom-nav-icon" aria-hidden="true">
            {item.icon}
          </span>
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
