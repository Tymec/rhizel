import { EXTRAS, type Extra } from "@rhizel/shared";
import { Link } from "react-router";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { useKeys } from "../../api/keyQueries";
import { useNodes } from "../../api/nodeQueries";
import { Icon } from "../../components/icons";
import { errorText } from "../../components/SaveForm";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { useExtras } from "../../extras";
import { strings } from "../../strings";

const X = strings.extras;

/** Where an extra's own settings live (Supplies has none). */
export const EXTRA_PAGES: Partial<Record<Extra, { to: string; section: "money" | "nodes" | "assistants" }>> = {
  costs: { to: "/settings/money", section: "money" },
  nodes: { to: "/settings/nodes", section: "nodes" },
  assistants: { to: "/settings/assistants", section: "assistants" },
};

/** The extra a settings section belongs to, if it is one. */
export const extraOfSection = (section: string): Extra | null =>
  (Object.entries(EXTRA_PAGES).find(([, v]) => v?.section === section)?.[0] as Extra | undefined) ?? null;

/** The four switches. Nodes and Assistants stay on while one exists (the server refuses too): the switch says why. */
export function ExtrasRows({ short = false }: { short?: boolean }) {
  const extras = useExtras();
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const nodes = useNodes();
  const keys = useKeys();
  const locked: Partial<Record<Extra, string>> = {
    ...((nodes.data?.length ?? 0) > 0 ? { nodes: X.lockedNodes } : {}),
    ...(keys.data?.some((k) => !k.revoked_at) ? { assistants: X.lockedAssistants } : {}),
  };
  return (
    <section aria-label={X.title} className="kit-card">
      {EXTRAS.map((key) => {
        const row = X.rows[key];
        const on = extras[key];
        const page = EXTRA_PAGES[key];
        const lock = locked[key];
        const sub = lock ?? (short ? X.phoneSubs[key] : row.sub);
        const main = (
          <>
            <span className="kit-row-title">{row.title}</span>
            <span className="kit-row-sub">{sub}</span>
          </>
        );
        return (
          <div key={key} className="kit-row">
            {on && page ? (
              <Link to={page.to} className="extras-row-main">
                {main}
              </Link>
            ) : (
              <span className="extras-row-main">{main}</span>
            )}
            <span className="extras-row-end">
              {on && page && <Icon name="forward" size={18} />}
              <Switch
                label={row.title}
                on={on}
                disabled={!settings.data || save.isPending || (on && lock !== undefined)}
                onChange={(v) =>
                  save.mutate({ extras: { [key]: v } }, { onError: (err) => toast.show(errorText(err)) })
                }
              />
            </span>
          </div>
        );
      })}
    </section>
  );
}

/** Settings › Extras (wide, and the phone page): the intro and the four switches. */
export function Extras() {
  return (
    <>
      <p className="muted settings-intro">{X.intro}</p>
      <ExtrasRows />
    </>
  );
}

/** The phone settings list: the Extras card inside it. */
export function ExtrasCard() {
  return (
    <section aria-label={X.title} className="stack-tight">
      <div className="extras-heading">
        <h2 className="settings-group-title">{X.title}</h2>
        <span className="muted small">{X.introPhone}</span>
      </div>
      <ExtrasRows short />
    </section>
  );
}

/** A section reached by URL while its extra is off (a bookmark): one line and an Enable button. */
export function ExtraOffNotice({ extra }: { extra: Extra }) {
  const save = usePatchSettings();
  const toast = useToast();
  return (
    <div className="kit-card kit-card-pad settings-off-notice">
      <b>{X.offNotice(X.rows[extra].title)}</b>
      <button
        type="button"
        className="button-primary"
        disabled={save.isPending}
        onClick={() => save.mutate({ extras: { [extra]: true } }, { onError: (err) => toast.show(errorText(err)) })}
      >
        {X.enable}
      </button>
    </div>
  );
}
