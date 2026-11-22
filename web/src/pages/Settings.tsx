import { useState } from "react";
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
