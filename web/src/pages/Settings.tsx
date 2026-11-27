import type { ReactNode } from "react";
import { Link } from "react-router";
import { useSettings } from "../api/careQueries";
import { useNotify } from "../api/notifyQueries";
import { Icon, type IconName } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { LogoutButton } from "../components/LogoutButton";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { SpeciesList } from "./Species";
import { Changelog } from "./settings/About";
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

/**
 * Settings is a list of sections. Phone: the list, and each section its own page with a back link.
 * Wide: the list on the left and the section (General by default) on the right.
 */
export function Settings({ section, page }: { section?: SettingsSection; page?: "changelog" }) {
  const wide = useWide();
  // A page inside a section (General › Changelog): the section stays current in the list.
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
    ) : null;
  if (wide)
    return (
      <div className="settings-shell">
        <header className="settings-tabs-head">
          <div className="settings-page-title">{strings.pages.settings}</div>
          <SectionList current={section ?? "general"} />
        </header>
        {body ?? <Section name={section ?? "general"} />}
      </div>
    );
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

/** A section's page: on the phone a back link to Settings above the title; on wide screens tabs sit above. */
export function SectionPage({
  title,
  children,
  backTo = "/settings",
  backLabel = strings.pages.settings,
  showHeadingOnWide = false,
}: {
  title: string;
  children: ReactNode;
  backTo?: string;
  backLabel?: string;
  showHeadingOnWide?: boolean;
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
          <h1 className="settings-sub-title">{title}</h1>
        </div>
      ) : wide ? (
        <h1 className="visually-hidden">{title}</h1>
      ) : (
        <PageTitle title={title} />
      )}
      {children}
    </section>
  );
}

function SectionList({ current }: { current?: SettingsSection }) {
  const wide = useWide();
  const notify = useNotify();
  const devMode = useSettings().data?.developer_mode ?? false;
  const devices = notify.data?.push.devices.length ?? 0;
  const hint = (key: SettingsSection) =>
    key === "notifications" && devices ? strings.settings.pushOn(devices) : strings.settings.hints[key];
  const visible = SECTIONS.filter((x) => x.key !== "developer" || devMode || current === "developer");
  if (wide) {
    return (
      <nav aria-label={strings.pages.settings} className="settings-tabs">
        {visible.map(({ key, icon }) => (
          <Link
            key={key}
            to={`/settings/${key}`}
            className="settings-tab"
            aria-current={current === key ? "page" : undefined}
          >
            <Icon name={icon} size={16} />
            <span>{strings.settings.sections[key]}</span>
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <div className="stack">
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
