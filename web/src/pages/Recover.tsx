import { useNavigate } from "react-router";
import { useRecover } from "../api/queries";
import { Card, PageTitle, TopBar } from "../components/kit";
import { NewPasswordFields, newPasswordOk } from "../components/NewPasswordFields";
import { SaveForm } from "../components/SaveForm";
import { useToast } from "../components/Toast";
import { strings } from "../strings";

const P = strings.password;
const R = P.recover;

/** Forgot password?: a one-time code from the server's own computer sets a new one. Works without a login. */
export function Recover() {
  const recover = useRecover();
  const navigate = useNavigate();
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(R.command);
      toast.show(R.copied);
    } catch {
      toast.show(R.copyFailed);
    }
  };
  return (
    <main className="recover stack">
      <TopBar backTo="/login" backLabel={strings.login.title} />
      <div>
        <PageTitle title={R.title} />
        <p className="muted recover-sub">{R.sub}</p>
      </div>
      <Card className="recover-card">
        <p className="recover-step">
          <span className="recover-num">1</span>
          <span>{R.run}</span>
        </p>
        <div className="key-box">
          <code>{R.command}</code>
          <button type="button" className="button-soft" onClick={() => void copy()}>
            {R.copy}
          </button>
        </div>
        <p className="recover-step">
          <span className="recover-num">2</span>
          <span>{R.type}</span>
        </p>
        <SaveForm
          initial={{ code: "", password: "", again: "" }}
          submitLabel={R.submit}
          canSubmit={(v) => v.code.trim() !== "" && newPasswordOk(v)}
          errorFor={(err) => (err.code === "forbidden" ? R.wrong : undefined)}
          onSave={(v) => recover.mutateAsync({ code: v.code.trim(), password: v.password })}
          onSaved={() => navigate("/", { replace: true })}
          render={(v, set) => (
            <>
              <label className="field">
                <span>{R.code}</span>
                {/* one-time-code: password managers must not save it as the username. */}
                <input
                  type="text"
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={64}
                  placeholder={R.codeExample}
                  className="recover-code"
                  value={v.code}
                  onChange={(e) => set({ ...v, code: e.target.value })}
                />
              </label>
              <NewPasswordFields value={v} onChange={(n) => set({ ...v, ...n })} />
              <p className="muted small password-hint">{R.note}</p>
            </>
          )}
        />
      </Card>
    </main>
  );
}
