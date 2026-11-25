import type { ReactNode } from "react";
import { Link } from "react-router";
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
import { General } from "./settings/General";
import { Notifications } from "./settings/Notifications";

export type SettingsSection = "general" | "notifications" | "species" | "assistants" | "data";

const SECTIONS: { key: SettingsSection; icon: IconName }[] = [
  { key: "general", icon: "settings" },
  { key: "notifications", icon: "bell" },
  { key: "species", icon: "plants" },
  { key: "assistants", icon: "key" },
  { key: "data", icon: "download" },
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
      >
        <Changelog />
      </SectionPage>
    ) : null;
  if (wide)
    return (
      <div className="settings-split">
        <SectionList current={section ?? "general"} />
        {body ?? <Section name={section ?? "general"} />}
      </div>
    );
  if (body) return body;
  if (!section)
    return (
      <section className="page page-narrow stack">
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
    ) : (
      <Data />
    );
  return <SectionPage title={strings.settings.sections[name]}>{body}</SectionPage>;
}

/** A section's page: on the phone a back link to Settings above the title. */
export function SectionPage({
  title,
  children,
  backTo = "/settings",
  backLabel = strings.pages.settings,
}: {
  title: string;
  children: ReactNode;
  backTo?: string;
  backLabel?: string;
}) {
  const wide = useWide();
  return (
    <section className="page page-narrow stack">
      {!wide && <TopBar backTo={backTo} backLabel={backLabel} />}
      <PageTitle title={title} />
      {children}
    </section>
  );
}

function SectionList({ current }: { current?: SettingsSection }) {
  const wide = useWide();
  const notify = useNotify();
  const devices = notify.data?.push.devices.length ?? 0;
  const hint = (key: SettingsSection) =>
    key === "notifications" && devices ? strings.settings.pushOn(devices) : strings.settings.hints[key];
  if (wide) {
    return (
      <aside className="settings-side">
        <div className="settings-side-label">{strings.pages.settings}</div>
        <nav aria-label={strings.pages.settings} className="settings-nav">
          {SECTIONS.map(({ key, icon }) => (
            <Link
              key={key}
              to={`/settings/${key}`}
              className="settings-nav-item"
              aria-current={current === key ? "page" : undefined}
            >
              <Icon name={icon} size={17} />
              <span className="ellipsis">{strings.settings.sections[key]}</span>
            </Link>
          ))}
        </nav>
      </aside>
    );
  }
  return (
    <div className="stack">
      <nav aria-label={strings.pages.settings} className="kit-card">
        {SECTIONS.map(({ key, icon }) => (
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
      <p className="muted small">{strings.settings.remindersNote}</p>
      <LogoutButton />
    </div>
  );
}
