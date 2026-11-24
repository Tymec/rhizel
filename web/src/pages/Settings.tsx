import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useNotify } from "../api/notifyQueries";
import { useLogout } from "../api/queries";
import { Icon, type IconName } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { SpeciesList } from "./Species";
import { Assistants } from "./settings/Assistants";
import { Export } from "./settings/Export";
import { General } from "./settings/General";
import { Notifications } from "./settings/Notifications";

export type SettingsSection = "general" | "notifications" | "species" | "assistants" | "export";

const SECTIONS: { key: SettingsSection; icon: IconName }[] = [
  { key: "general", icon: "settings" },
  { key: "notifications", icon: "bell" },
  { key: "species", icon: "plants" },
  { key: "assistants", icon: "key" },
  { key: "export", icon: "download" },
];

/**
 * Settings is a list of sections. Phone: the list, and each section its own page with a back link.
 * Wide: the list on the left and the section (General by default) on the right.
 */
export function Settings({ section }: { section?: SettingsSection }) {
  const wide = useWide();
  if (wide)
    return (
      <div className="settings-split">
        <SectionList current={section ?? "general"} />
        <Section name={section ?? "general"} />
      </div>
    );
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
      <Export />
    );
  return <SectionPage title={strings.settings.sections[name]}>{body}</SectionPage>;
}

/** A section's page: on the phone a back link to Settings above the title. */
export function SectionPage({ title, children }: { title: string; children: ReactNode }) {
  const wide = useWide();
  return (
    <section className="page page-narrow stack">
      {!wide && <TopBar backTo="/settings" backLabel={strings.pages.settings} />}
      <PageTitle title={title} />
      {children}
    </section>
  );
}

function SectionList({ current }: { current?: SettingsSection }) {
  const wide = useWide();
  const logout = useLogout();
  const navigate = useNavigate();
  const notify = useNotify();
  const devices = notify.data?.push.devices.length ?? 0;
  const hint = (key: SettingsSection) =>
    key === "notifications" && devices ? strings.settings.pushOn(devices) : strings.settings.hints[key];
  return (
    <div className={wide ? "settings-side" : "stack"}>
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
              {!wide && <span className="kit-row-sub ellipsis">{hint(key)}</span>}
            </span>
            {!wide && <Icon name="forward" size={18} />}
          </Link>
        ))}
      </nav>
      {!wide && <p className="muted small">{strings.settings.remindersNote}</p>}
      <button
        type="button"
        className="button-soft"
        disabled={logout.isPending}
        onClick={() => logout.mutate(undefined, { onSettled: () => navigate("/login", { replace: true }) })}
      >
        {strings.actions.logOut}
      </button>
    </div>
  );
}
