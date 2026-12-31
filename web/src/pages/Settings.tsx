import { type BackupStatus, EXTRAS } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, Fragment, type ReactNode, useContext } from "react";
import { Link } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { useSettings } from "../api/careQueries";
import { useExternal } from "../api/externalQueries";
import { useNotify } from "../api/notifyQueries";
import { Icon, type IconName } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { LogoutButton } from "../components/LogoutButton";
import { toggleNavCollapsed, useNavCollapsed } from "../components/sideNavState";
import { shown, useExtras } from "../extras";
import { FeedbackPage } from "../feedback/FeedbackList";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { SpeciesList } from "./Species";
import { AboutGroup, buildVersion, Changelog, newerRelease, VersionDot } from "./settings/About";
import { Assistants } from "./settings/Assistants";
import { Data } from "./settings/Data";
import { Developer } from "./settings/Developer";
import { ExternalDevices } from "./settings/ExternalDevices";
import { EXTRA_PAGES, ExtraOffNotice, Extras, ExtrasCard, extraOfSection } from "./settings/Extras";
import { General } from "./settings/General";
import { Money } from "./settings/Money";
import { Nodes } from "./settings/Nodes";
import { Notifications } from "./settings/Notifications";
import { Password } from "./settings/Password";
import { StyleGuide } from "./settings/StyleGuide";

export type SettingsSection =
  | "general"
  | "notifications"
  | "species"
  | "assistants"
  | "nodes"
  | "devices"
  | "data"
  | "password"
  | "developer"
  | "money"
  | "extras"
  | "about";

/** The lists' order. Money, Nodes and Assistants are pages of their extras, listed under Extras instead. */
const SECTIONS: { key: SettingsSection; icon: IconName }[] = [
  { key: "general", icon: "settings" },
  { key: "notifications", icon: "bell" },
  { key: "species", icon: "plants" },
  { key: "data", icon: "download" },
  { key: "password", icon: "lock" },
  { key: "extras", icon: "more" },
  { key: "about", icon: "info" },
  // Only while developer mode is on (Look and time). Stays last.
  { key: "developer", icon: "code" },
];
/** The icons of the extras' own pages, listed under Extras. */
const EXTRA_ICONS: Partial<Record<keyof typeof EXTRA_PAGES, IconName>> = {
  costs: "costs",
  nodes: "node",
  assistants: "key",
};
const ALL_KEYS: SettingsSection[] = [...SECTIONS.map((s) => s.key), "money", "nodes", "devices", "assistants"];

/** External devices sit under Nodes: on while the Sensor nodes extra is on and the broker is set up. */
function useDevicesLink(): boolean {
  const extras = useExtras();
  const ext = useExternal(shown(extras, "nodes"));
  return shown(extras, "nodes") && ext.data?.broker.configured === true;
}

function DevicesSideLink({ current, collapsed }: { current: boolean; collapsed: boolean }) {
  const title = strings.settings.sections.devices;
  return (
    <Link
      to="/settings/devices"
      className="side-nav-item settings-sub-item"
      aria-current={current ? "page" : undefined}
      title={collapsed ? title : undefined}
    >
      <Icon name="node" size={16} />
      <span className="side-nav-label">{title}</span>
    </Link>
  );
}

/** True when Shell is already rendering the Linear-style SettingsSideNav in the main sidebar slot. */
export const SettingsNavInShell = createContext(false);

/** Derive the active Settings section from a `/settings…` pathname. */
export function settingsSectionFor(pathname: string): SettingsSection {
  if (pathname === "/settings/changelog") return "about";
  const seg = pathname.split("/")[2];
  return ALL_KEYS.find((k) => k === seg) ?? "general";
}

/**
 * Linear-style Settings sidebar for wide screens (UI design §12.3): replaces the main sidebar on `/settings/*`
 * so 8+ sections never crowd a horizontal tab strip or stack two sidebars side by side.
 */
export function SettingsSideNav({ current }: { current: SettingsSection }) {
  const devMode = useSettings().data?.developer_mode ?? false;
  const about = useAbout().data;
  const extras = useExtras();
  const collapsed = useNavCollapsed();
  const toggleLabel = collapsed ? strings.navActions.expand : strings.navActions.collapse;
  const versionText = about ? (buildVersion(about) ? `v${buildVersion(about)}` : strings.about.devShort) : "";
  const visible = SECTIONS.filter((x) => x.key !== "developer" || devMode || current === "developer");
  // Their own settings pages, one click away under Extras while the extra is on.
  const subItems = EXTRAS.filter((e) => shown(extras, e) && EXTRA_PAGES[e]);
  const devicesOn = useDevicesLink();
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
          <Fragment key={key}>
            <Link
              to={`/settings/${key}`}
              className="side-nav-item"
              aria-current={current === key ? "page" : undefined}
              title={collapsed ? strings.settings.sections[key] : undefined}
            >
              <Icon name={icon} size={19} />
              <span className="side-nav-label">{strings.settings.sections[key]}</span>
            </Link>
            {key === "extras" && (subItems.length > 0 || devicesOn) && (
              <div className="settings-sub-items">
                {subItems.map((e) => (
                  <Link
                    key={e}
                    to={EXTRA_PAGES[e]?.to ?? "/settings/extras"}
                    className="side-nav-item settings-sub-item"
                    aria-current={current === EXTRA_PAGES[e]?.section ? "page" : undefined}
                  >
                    <Icon name={EXTRA_ICONS[e] ?? "more"} size={16} />
                    <span className="side-nav-label">{strings.extras.rows[e].title}</span>
                  </Link>
                ))}
                {devicesOn && <DevicesSideLink current={current === "devices"} collapsed={collapsed} />}
              </div>
            )}
          </Fragment>
        ))}
      </nav>
      <div className="side-nav-footer">
        {about ? (
          <Link to="/settings/about" className="side-nav-version" title={collapsed ? versionText : undefined}>
            {collapsed && <Icon name="info" size={16} className="side-nav-version-icon" />}
            <span className="side-nav-label">{`${strings.about.title} · ${versionText}`}</span>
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
export function Settings({
  section,
  page,
}: {
  section?: SettingsSection;
  page?: "changelog" | "feedback" | "style-guide";
}) {
  const wide = useWide();
  const collapsed = useNavCollapsed();
  const inShell = useContext(SettingsNavInShell);
  const current = section ?? "general";
  // A page inside a section (General › Changelog, Developer › Feedback): the section stays current in the list.
  const body =
    page === "changelog" ? (
      <SectionPage
        title={strings.about.changelog}
        backTo="/settings/about"
        backLabel={strings.settings.sections.about}
        showHeadingOnWide
      >
        <Changelog />
      </SectionPage>
    ) : page === "feedback" ? (
      <FeedbackPage />
    ) : page === "style-guide" ? (
      <SectionPage
        title={strings.styleGuide.title}
        backTo="/settings/developer"
        backLabel={strings.settings.sections.developer}
        showHeadingOnWide
      >
        <StyleGuide />
      </SectionPage>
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
        <TopBar backTo="/more" backLabel={strings.more.title} />
        <PageTitle title={strings.pages.settings} />
        <SectionList />
      </section>
    );
  return <Section name={section} />;
}

function Section({ name }: { name: SettingsSection }) {
  const extras = useExtras();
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
    ) : name === "devices" ? (
      <ExternalDevices />
    ) : name === "developer" ? (
      <Developer />
    ) : name === "money" ? (
      <Money />
    ) : name === "extras" ? (
      <Extras />
    ) : name === "password" ? (
      <Password />
    ) : name === "about" ? (
      <AboutGroup />
    ) : (
      <Data />
    );
  // A bookmark to the settings of an extra that is off says so, with a way back on (the data is kept).
  const extra = extraOfSection(name);
  const hidden = extra !== null && !extras[extra];
  const title = strings.settings.sections[name];
  return (
    <SectionPage
      title={title}
      backTo={extra ? "/settings/extras" : undefined}
      backLabel={extra ? strings.settings.sections.extras : undefined}
    >
      {hidden && extra ? <ExtraOffNotice extra={extra} /> : body}
    </SectionPage>
  );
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

/** Phone: a row under Extras for the external devices page (broker set up, Sensor nodes on). */
function DevicesCard() {
  const on = useDevicesLink();
  if (!on) return null;
  return (
    <nav aria-label={strings.settings.sections.devices} className="kit-card">
      <Link to="/settings/devices" className="kit-row settings-link">
        <span className="settings-link-icon">
          <Icon name="node" size={20} />
        </span>
        <span className="kit-row-main">
          <span className="kit-row-title ellipsis">{strings.settings.sections.devices}</span>
          <span className="kit-row-sub ellipsis">{strings.settings.hints.devices}</span>
        </span>
        <Icon name="forward" size={18} />
      </Link>
    </nav>
  );
}

function SectionList({ current }: { current?: SettingsSection }) {
  const notify = useNotify();
  const settings = useSettings();
  const about = useAbout().data;
  const qc = useQueryClient();
  const devMode = settings.data?.developer_mode ?? false;
  const devices = notify.data?.push.devices.length ?? 0;
  const last = qc.getQueryData<BackupStatus>(["backups"])?.last;
  const lastText =
    last?.ok &&
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: settings.data?.timezone ?? "UTC",
    }).format(new Date(last.at));
  const hint = (key: SettingsSection) =>
    key === "notifications"
      ? devices
        ? strings.settings.pushOn(devices)
        : strings.settings.hints.notifications
      : key === "data" && lastText
        ? strings.settings.lastBackup(lastText)
        : key === "about"
          ? about
            ? strings.settings.aboutLine(buildVersion(about) ?? strings.about.devShort)
            : strings.settings.hints.about
          : strings.settings.hints[key];
  const visible = SECTIONS.filter((x) => x.key !== "developer" || devMode || current === "developer");
  const row = ({ key, icon }: { key: SettingsSection; icon: IconName }) => (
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
      {key === "about" && about && newerRelease(about) && <VersionDot />}
      <Icon name="forward" size={18} />
    </Link>
  );
  const before = visible.filter((x) => ["general", "notifications", "species", "data", "password"].includes(x.key));
  const after = visible.filter((x) => ["about", "developer"].includes(x.key));
  return (
    <div className="stack">
      <nav aria-label={strings.pages.settings} className="kit-card">
        {before.map(row)}
      </nav>
      <ExtrasCard />
      <DevicesCard />
      <nav aria-label={strings.settings.sections.about} className="kit-card">
        {after.map(row)}
      </nav>
      <LogoutButton />
    </div>
  );
}
