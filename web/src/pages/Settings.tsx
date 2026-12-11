import { createContext, type ReactNode, useContext } from "react";
import { Link } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { useSettings } from "../api/careQueries";
import { useNotify } from "../api/notifyQueries";
import { Icon, type IconName } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { LogoutButton } from "../components/LogoutButton";
import { toggleNavCollapsed, useNavCollapsed } from "../components/sideNavState";
import { FeedbackPage } from "../feedback/FeedbackList";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { SpeciesList } from "./Species";
import { buildVersion, Changelog, newerRelease, VersionDot } from "./settings/About";
import { Assistants } from "./settings/Assistants";
import { Data } from "./settings/Data";
import { Developer } from "./settings/Developer";
import { General } from "./settings/General";
import { Money } from "./settings/Money";
import { Nodes } from "./settings/Nodes";
import { Notifications } from "./settings/Notifications";

export type SettingsSection =
  | "general"
  | "notifications"
  | "species"
  | "assistants"
  | "nodes"
  | "data"
  | "developer"
  | "money";

const SECTIONS: { key: SettingsSection; icon: IconName }[] = [
  { key: "general", icon: "settings" },
  { key: "notifications", icon: "bell" },
  { key: "species", icon: "plants" },
  { key: "assistants", icon: "key" },
  { key: "nodes", icon: "node" },
  { key: "data", icon: "download" },
  { key: "money", icon: "costs" },
  // Only while developer mode is on (General). Stays last.
  { key: "developer", icon: "code" },
];

/** True when Shell is already rendering the Linear-style SettingsSideNav in the main sidebar slot. */
export const SettingsNavInShell = createContext(false);

/** Derive the active Settings section from a `/settings…` pathname. */
export function settingsSectionFor(pathname: string): SettingsSection {
  if (pathname === "/settings/changelog") return "general";
  const seg = pathname.split("/")[2];
  return SECTIONS.find((s) => s.key === seg)?.key ?? "general";
}

/**
 * Linear-style Settings sidebar for wide screens (UI design §12.3): replaces the main sidebar on `/settings/*`
 * so 8+ sections never crowd a horizontal tab strip or stack two sidebars side by side.
 */
export function SettingsSideNav({ current }: { current: SettingsSection }) {
  const devMode = useSettings().data?.developer_mode ?? false;
  const about = useAbout().data;
  const collapsed = useNavCollapsed();
  const toggleLabel = collapsed ? strings.navActions.expand : strings.navActions.collapse;
  const versionText = about ? (buildVersion(about) ? `v${buildVersion(about)}` : strings.about.devShort) : "";
  const visible = SECTIONS.filter((x) => x.key !== "developer" || devMode || current === "developer");
  return (
    <aside className={collapsed ? "side-nav settings-sidebar side-nav-collapsed" : "side-nav settings-sidebar"}>
      <div className="settings-side-head">
        <Link to="/" className="settings-back-app" title={collapsed ? strings.settings.backToApp : undefined}>
          <Icon name="back" size={16} />
          <span className="side-nav-label">{strings.settings.backToApp}</span>
        </Link>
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
      <div className="settings-sidebar-heading">{strings.pages.settings}</div>
      <nav aria-label={strings.pages.settings} className="settings-sidebar-nav">
        {visible.map(({ key, icon }) => (
          <Link
            key={key}
            to={`/settings/${key}`}
            className="side-nav-item"
            aria-current={current === key ? "page" : undefined}
            title={collapsed ? strings.settings.sections[key] : undefined}
          >
            <Icon name={icon} size={19} />
            <span className="side-nav-label">{strings.settings.sections[key]}</span>
          </Link>
        ))}
      </nav>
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
    </aside>
  );
}

/**
 * Settings is a list of sections. Phone: the grouped list, and each section its own page with a back link.
 * Wide: the Linear-style SettingsSideNav in the sidebar slot, and the active section centred beside it.
 */
export function Settings({ section, page }: { section?: SettingsSection; page?: "changelog" | "feedback" }) {
  const wide = useWide();
  const collapsed = useNavCollapsed();
  const inShell = useContext(SettingsNavInShell);
  const current = section ?? "general";
  // A page inside a section (General › Changelog, Developer › Feedback): the section stays current in the list.
  const body =
    page === "changelog" ? (
      <SectionPage
        title={strings.about.changelog}
        backTo="/settings/general"
        backLabel={strings.settings.sections.general}
        showHeadingOnWide
      >
        <Changelog />
      </SectionPage>
    ) : page === "feedback" ? (
      <FeedbackPage />
    ) : null;
  if (wide) {
    const content = <div className="settings-shell">{body ?? <Section name={current} />}</div>;
    if (inShell) return content;
    return (
      <div className={collapsed ? "settings-standalone nav-collapsed" : "settings-standalone"}>
        <SettingsSideNav current={current} />
        {content}
      </div>
    );
  }
  if (body) return body;
  if (!section)
    return (
      <section className="page page-narrow stack">
        <TopBar backTo="/" backLabel={strings.pages.today} />
        <PageTitle title={strings.pages.settings} />
        <SectionList />
      </section>
    );
  return <Section name={section} />;
}

function Section({ name }: { name: SettingsSection }) {
  const body =
    name === "general" ? (
      <General />
    ) : name === "notifications" ? (
      <Notifications />
    ) : name === "species" ? (
      <SpeciesList />
    ) : name === "assistants" ? (
      <Assistants />
    ) : name === "nodes" ? (
      <Nodes />
    ) : name === "developer" ? (
      <Developer />
    ) : name === "money" ? (
      <Money />
    ) : (
      <Data />
    );
  return <SectionPage title={strings.settings.sections[name]}>{body}</SectionPage>;
}

/** A section's page: on the phone a back link to Settings above the title; on wide screens a clean page heading. */
export function SectionPage({
  title,
  children,
  backTo = "/settings",
  backLabel = strings.pages.settings,
  showHeadingOnWide = false,
  actions,
}: {
  title: string;
  children: ReactNode;
  backTo?: string;
  backLabel?: string;
  showHeadingOnWide?: boolean;
  actions?: ReactNode;
}) {
  const wide = useWide();
  return (
    <section className={wide ? "settings-section stack" : "page page-narrow stack"}>
      {!wide && <TopBar backTo={backTo} backLabel={backLabel} />}
      {wide && showHeadingOnWide ? (
        <div className="settings-sub-head">
          <Link to={backTo} className="settings-sub-back">
            <Icon name="back" size={16} />
            {backLabel}
          </Link>
          <div className="settings-sub-head-row">
            <h1 className="settings-sub-title">{title}</h1>
            {actions}
          </div>
        </div>
      ) : (
        <PageTitle title={title} aside={actions} />
      )}
      {children}
    </section>
  );
}

function SectionList({ current }: { current?: SettingsSection }) {
  const notify = useNotify();
  const devMode = useSettings().data?.developer_mode ?? false;
  const devices = notify.data?.push.devices.length ?? 0;
  const hint = (key: SettingsSection) =>
    key === "notifications" && devices ? strings.settings.pushOn(devices) : strings.settings.hints[key];
  const visible = SECTIONS.filter((x) => x.key !== "developer" || devMode || current === "developer");
  return (
    <div className="stack">
      <nav aria-label={strings.gallery.title} className="kit-card">
        <Link to="/gallery" className="kit-row settings-link">
          <span className="settings-link-icon">
            <Icon name="photo" size={20} />
          </span>
          <span className="kit-row-main">
            <span className="kit-row-title ellipsis">{strings.gallery.title}</span>
            <span className="kit-row-sub ellipsis">{strings.gallery.navSub}</span>
          </span>
          <Icon name="forward" size={18} />
        </Link>
      </nav>
      <nav aria-label={strings.pages.settings} className="kit-card">
        {visible.map(({ key, icon }) => (
          <Link
            key={key}
            to={`/settings/${key}`}
            className="kit-row settings-link"
            aria-current={current === key ? "page" : undefined}
          >
            <span className="settings-link-icon">
              <Icon name={icon} size={20} />
            </span>
            <span className="kit-row-main">
              <span className="kit-row-title ellipsis">{strings.settings.sections[key]}</span>
              <span className="kit-row-sub ellipsis">{hint(key)}</span>
            </span>
            <Icon name="forward" size={18} />
          </Link>
        ))}
      </nav>
      <LogoutButton />
    </div>
  );
}
