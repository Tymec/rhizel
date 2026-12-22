import { PASSWORD_MIN } from "@rhizel/shared";
import { strings } from "../strings";

const P = strings.password;

export type NewPassword = { password: string; again: string };

/** Long enough and typed the same twice: the only rules. */
export const newPasswordOk = (v: NewPassword) => v.password.length >= PASSWORD_MIN && v.password === v.again;

/** The new password, twice: side by side where there's room. */
export function NewPasswordFields({ value, onChange }: { value: NewPassword; onChange: (v: NewPassword) => void }) {
  const short = value.password !== "" && value.password.length < PASSWORD_MIN;
  const differ = !short && value.again !== "" && value.again !== value.password;
  return (
    <>
      <div className="password-pair">
        <label className="field">
          <span>{P.next}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={value.password}
            onChange={(e) => onChange({ ...value, password: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{P.again}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={value.again}
            onChange={(e) => onChange({ ...value, again: e.target.value })}
          />
        </label>
      </div>
      {(short || differ) && (
        <p className="muted small password-hint" role="status">
          {short ? P.tooShort : P.differ}
        </p>
      )}
    </>
  );
}
