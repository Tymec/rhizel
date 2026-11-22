import { useId, useMemo, useState } from "react";
import { usePatchSettings, useSettings } from "../api/careQueries";
import { errorText } from "../components/SaveForm";
import { useToast } from "../components/Toast";
import { Link, useNavigate } from "react-router";
import { useLogout } from "../api/queries";
import { PageTitle, Segmented } from "../components/kit";
import { strings } from "../strings";
import { APPEARANCES, type Appearance, getAppearance, setAppearance } from "../theme";

export function Settings() {
  const logout = useLogout();
  const navigate = useNavigate();
  const [appearance, setChoice] = useState<Appearance>(getAppearance);
  const choose = (a: Appearance) => {
    setAppearance(a);
    setChoice(a);
  };
  return (
    <section className="page page-narrow stack">
      <PageTitle title={strings.pages.settings} />
      <div className="kit-card kit-card-pad settings-row">
        <span className="field-label">{strings.settings.appearance}</span>
        <Segmented
          label={strings.settings.appearance}
          value={appearance}
          onChange={choose}
          options={APPEARANCES.map((a) => ({ value: a, label: strings.settings.appearanceOptions[a] }))}
        />
      </div>
      <TimezoneRow />
      <ul className="list list-flush">
        <li>
          <Link to="/settings/species" className="list-item">
            <span>{strings.settings.species}</span>
            <span className="muted small">{strings.settings.speciesHint}</span>
          </Link>
        </li>
      </ul>
      <p className="muted small">{strings.settings.remindersNote}</p>
      <button
        type="button"
        className="button-soft"
        disabled={logout.isPending}
        onClick={() => logout.mutate(undefined, { onSettled: () => navigate("/login", { replace: true }) })}
      >
        {strings.actions.logOut}
      </button>
    </section>
  );
}

/** The timezone days and "today" are counted in (design §7); wins over the server's TZ. */
function TimezoneRow() {
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const id = useId();
  const current = settings.data?.timezone ?? "";
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf("timeZone");
    return current && !all.includes(current) ? [current, ...all] : all;
  }, [current]);
  return (
    <div className="kit-card kit-card-pad settings-row">
      <label className="field-label" htmlFor={id}>
        {strings.settings.timezone}
      </label>
      <select
        id={id}
        value={current}
        disabled={!settings.data || save.isPending}
        onChange={(e) => save.mutate({ timezone: e.target.value }, { onSuccess: () => toast.show(strings.settings.timezoneSaved), onError: (err) => toast.show(errorText(err)) })}
      >
        {zones.map((z) => (
          <option key={z} value={z}>
            {z.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </div>
  );
}
