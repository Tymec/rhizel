import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useLogout } from "../api/queries";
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
    <section className="page">
      <h1>{strings.pages.settings}</h1>
      <fieldset className="fieldset">
        <legend>{strings.settings.appearance}</legend>
        {APPEARANCES.map((a) => (
          <label key={a} className="check">
            <input type="radio" name="appearance" checked={appearance === a} onChange={() => choose(a)} />
            {strings.settings.appearanceOptions[a]}
          </label>
        ))}
      </fieldset>
      <ul className="list">
        <li>
          <Link to="/settings/species" className="list-item">
            <span>{strings.settings.species}</span>
            <span className="muted small">{strings.settings.speciesHint}</span>
          </Link>
        </li>
      </ul>
      <button
        type="button"
        className="button"
        disabled={logout.isPending}
        onClick={() => logout.mutate(undefined, { onSettled: () => navigate("/login", { replace: true }) })}
      >
        {strings.actions.logOut}
      </button>
    </section>
  );
}
