import { NavLink } from "react-router";
import { strings } from "../strings";
import { Icon } from "./icons";
import { NAV_ITEMS } from "./navItems";

/** Wide-screen navigation (UI design §11.1). */
export function SideNav() {
  return (
    <nav className="side-nav" aria-label="Main">
      <div className="side-nav-brand">
        <span className="side-nav-mark">
          <Icon name="plants" size={20} />
        </span>
        <b>{strings.appName}</b>
      </div>
      {NAV_ITEMS.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className="side-nav-item">
          <Icon name={item.icon} size={21} />
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
