import { useState } from "react";
import { useChangePassword } from "../../api/queries";
import { Card } from "../../components/kit";
import { NewPasswordFields, newPasswordOk } from "../../components/NewPasswordFields";
import { SaveForm } from "../../components/SaveForm";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";

const P = strings.password;

/** Settings › Password: a new login password. The server logs every other device out. */
export function Password() {
  const change = useChangePassword();
  const toast = useToast();
  // A new key empties the form after a change.
  const [round, setRound] = useState(0);
  return (
    <Card className="password-card">
      <SaveForm
        key={round}
        initial={{ current: "", password: "", again: "" }}
        submitLabel={P.change.submit}
        canSubmit={(v) => v.current !== "" && newPasswordOk(v)}
        errorFor={(err) => (err.code === "forbidden" ? P.change.wrong : undefined)}
        onSave={(v) => change.mutateAsync({ current: v.current, password: v.password })}
        onSaved={() => {
          toast.show(P.change.saved);
          setRound((n) => n + 1);
        }}
        render={(v, set) => (
          <>
            <label className="field">
              <span>{P.current}</span>
              <input
                type="password"
                autoComplete="current-password"
                value={v.current}
                onChange={(e) => set({ ...v, current: e.target.value })}
              />
            </label>
            <NewPasswordFields value={v} onChange={(n) => set({ ...v, ...n })} />
            <p className="muted small password-hint">{P.change.note}</p>
          </>
        )}
      />
    </Card>
  );
}
