import { NavLink } from "react-router";
import { strings } from "../strings";
import { Icon, type IconName } from "./icons";

const ITEMS: { to: string; label: string; icon: IconName; end: boolean }[] = [
  { to: "/", label: strings.nav.today, icon: "today", end: true },
  { to: "/plants", label: strings.nav.plants, icon: "plants", end: false },
  { to: "/places", label: strings.nav.places, icon: "places", end: false },
  { to: "/propagation", label: strings.nav.propagation, icon: "propagate", end: false },
  { to: "/settings", label: strings.nav.settings, icon: "settings", end: false },
];

export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Main">
      {ITEMS.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className="bottom-nav-item">
          <Icon name={item.icon} />
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
