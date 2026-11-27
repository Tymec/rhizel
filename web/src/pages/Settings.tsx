import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useSettings } from "../api/careQueries";
import { ApiRequestError } from "../api/client";
import { useNotify } from "../api/notifyQueries";
import { useLogout } from "../api/queries";
import { Icon, type IconName } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { clearOutbox, useOutbox } from "../offline/outbox";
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
  { key: "developer", icon: "settings" },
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
  const logout = useLogout();
  const navigate = useNavigate();
  const outbox = useOutbox();
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  // Waiting changes are dropped only once the server has really logged this phone out: offline, nothing changes.
  const leave = (dropQueue = false) =>
    logout.mutate(undefined, {
      onSuccess: async () => {
        if (dropQueue) await clearOutbox();
        navigate("/login", { replace: true });
      },
      onError: (err) => {
        if (err instanceof ApiRequestError && (err.code === "offline" || err.code === "network"))
          toast.show(strings.offline.needsConnection);
        else navigate("/login", { replace: true });
      },
    });
  const notify = useNotify();
  const devMode = useSettings().data?.developer_mode ?? false;
  const devices = notify.data?.push.devices.length ?? 0;
  const hint = (key: SettingsSection) =>
    key === "notifications" && devices ? strings.settings.pushOn(devices) : strings.settings.hints[key];
  return (
    <div className={wide ? "settings-side" : "stack"}>
      <nav aria-label={strings.pages.settings} className="kit-card">
        {SECTIONS.filter((x) => x.key !== "developer" || devMode || current === "developer").map(({ key, icon }) => (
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
        onClick={() => (outbox.length ? setAsking(true) : leave())}
      >
        {strings.actions.logOut}
      </button>
      {/* Changes made offline live only on this phone: logging out would lose them, so ask first. */}
      <Sheet
        open={asking}
        title={strings.offline.logoutTitle(outbox.length)}
        sub={strings.offline.logoutBody}
        onClose={() => setAsking(false)}
        footer={
          <button
            type="button"
            className="button-danger"
            onClick={() => {
              setAsking(false);
              leave(true);
            }}
          >
            {strings.offline.logoutAnyway}
          </button>
        }
      >
        {null}
      </Sheet>
    </div>
  );
}
