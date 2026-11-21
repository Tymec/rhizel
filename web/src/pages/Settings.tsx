import { Link, useNavigate } from "react-router";
import { useLogout } from "../api/queries";
import { strings } from "../strings";

export function Settings() {
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <section className="page">
      <h1>{strings.pages.settings}</h1>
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
