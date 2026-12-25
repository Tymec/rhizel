import { type CameraLoginKind, cameraUrlProblem } from "@rhizel/shared";
import { useId, useState } from "react";
import { strings } from "../../strings";
import { Segmented } from "../kit";
import { type Draft, keeps, loginProblems, looksLikeHomeAssistant, type Saved } from "./connection";
import { HelpSheet } from "./HelpSheet";

const S = strings.cameras;

export function Field({
  label,
  required = true,
  value,
  onChange,
  type = "text",
  hint,
  invalid,
  inputMode,
  maxLength,
}: {
  label: string;
  required?: boolean;
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "password";
  hint?: string;
  invalid?: boolean;
  inputMode?: "url";
  maxLength?: number;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={required ? "field-req" : undefined}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        inputMode={inputMode}
        value={value}
        maxLength={maxLength}
        required={required}
        autoComplete={type === "password" ? "new-password" : "off"}
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && (
        <small id={`${id}-hint`} className={invalid ? "form-error" : "muted"}>
          {hint}
        </small>
      )}
    </div>
  );
}

/** Picture address and login. With a saved camera, its login is kept until replaced (same address only). */
export function ConnectionFields({
  draft,
  saved,
  sent = false,
  onChange,
}: {
  draft: Draft;
  saved?: Saved;
  /** The address is the one a found camera sent: no need to say where to find one. */
  sent?: boolean;
  onChange: (d: Draft) => void;
}) {
  const [help, setHelp] = useState(false);
  const set = (next: Partial<Draft>) => onChange({ ...draft, ...next });
  const problem = draft.url.trim() ? cameraUrlProblem(draft.url.trim()) : null;
  const kept = keeps(draft, saved);
  const wrong = loginProblems(draft);
  return (
    <>
      <Field
        label={S.address}
        inputMode="url"
        value={draft.url}
        hint={problem ?? (sent ? S.sentByCamera : S.addressHint)}
        invalid={problem !== null}
        onChange={(url) => set({ url })}
      />
      {!sent && (
        <button type="button" className="link-button cam-help" onClick={() => setHelp(true)}>
          {S.help}
        </button>
      )}
      <div className="field">
        <span className="field-label">{S.login}</span>
        <Segmented<CameraLoginKind>
          label={S.login}
          value={draft.kind}
          options={[
            { value: "none", label: S.loginNone },
            { value: "password", label: S.loginPassword },
            { value: "token", label: S.loginToken },
          ]}
          onChange={(kind) => set({ kind })}
        />
      </div>
      {kept ? (
        <div className="cam-kept">
          <p className="muted small">{S.loginKept}</p>
          <button type="button" className="link-button" onClick={() => set({ replace: true })}>
            {S.replace}
          </button>
        </div>
      ) : (
        <>
          {draft.kind === "password" && (
            <>
              <Field
                label={S.username}
                value={draft.username}
                maxLength={200}
                hint={wrong.username}
                invalid={wrong.username !== undefined}
                onChange={(username) => set({ username })}
              />
              <Field
                label={S.password}
                type="password"
                value={draft.password}
                maxLength={500}
                hint={wrong.password}
                invalid={wrong.password !== undefined}
                onChange={(password) => set({ password })}
              />
            </>
          )}
          {draft.kind === "token" && (
            <Field
              label={S.token}
              type="password"
              value={draft.token}
              maxLength={4000}
              hint={wrong.token ?? (looksLikeHomeAssistant(draft.url) ? S.haHint : undefined)}
              invalid={wrong.token !== undefined}
              onChange={(token) => set({ token })}
            />
          )}
        </>
      )}
      <p className="muted small">{S.loginPrivacy}</p>
      <HelpSheet open={help} onClose={() => setHelp(false)} />
    </>
  );
}
