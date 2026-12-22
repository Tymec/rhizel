import { Link, useNavigate } from "react-router";
import { useLogin } from "../api/queries";
import { SaveForm } from "../components/SaveForm";
import { strings } from "../strings";

export function Login() {
  const login = useLogin();
  const navigate = useNavigate();
  return (
    <main className="login">
      <div className="login-card">
        <div className="login-head">
          <span className="login-mark" aria-hidden="true">
            <img src="/icons/favicon.svg" alt="" width={52} height={52} />
          </span>
          <h1 className="login-title">{strings.appName}</h1>
          <p className="login-sub">Your plants, care &amp; propagation</p>
        </div>
        <SaveForm
          initial={{ password: "" }}
          submitLabel={strings.actions.logIn}
          onSave={(v) => login.mutateAsync(v.password)}
          onSaved={() => navigate("/", { replace: true })}
          render={(v, set) => (
            <label className="field">
              <span>{strings.login.password}</span>
              <input
                type="password"
                autoComplete="current-password"
                // biome-ignore lint/a11y/noAutofocus: the login form is the whole page
                autoFocus
                value={v.password}
                onChange={(e) => set({ password: e.target.value })}
              />
            </label>
          )}
        />
        <Link to="/recover" className="link-button login-forgot">
          {strings.password.recover.link}
        </Link>
      </div>
    </main>
  );
}
