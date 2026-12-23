import { type CameraLoginKind, cameraUrlProblem } from "@rhizel/shared";
import { useId, useState } from "react";
import { strings } from "../../strings";
import { Segmented } from "../kit";
import { type Draft, keeps, looksLikeHomeAssistant, type Saved } from "./connection";
import { HelpSheet } from "./HelpSheet";

const S = strings.cameras;

function Field({
  label,
  value,
  onChange,
  type = "text",
  hint,
  invalid,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "password";
  hint?: string;
  invalid?: boolean;
  inputMode?: "url";
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className="field-req">
        {label}
      </label>
      <input
        id={id}
        type={type}
        inputMode={inputMode}
        value={value}
        required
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
  onChange,
}: {
  draft: Draft;
  saved?: Saved;
  onChange: (d: Draft) => void;
}) {
  const [help, setHelp] = useState(false);
  const set = (next: Partial<Draft>) => onChange({ ...draft, ...next });
  const problem = draft.url.trim() ? cameraUrlProblem(draft.url.trim()) : null;
  const kept = keeps(draft, saved);
  return (
    <>
      <Field
        label={S.address}
        inputMode="url"
        value={draft.url}
        hint={problem ?? S.addressHint}
        invalid={problem !== null}
        onChange={(url) => set({ url })}
      />
      <button type="button" className="link-button cam-help" onClick={() => setHelp(true)}>
        {S.help}
      </button>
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
              <Field label={S.username} value={draft.username} onChange={(username) => set({ username })} />
              <Field
                label={S.password}
                type="password"
                value={draft.password}
                onChange={(password) => set({ password })}
              />
            </>
          )}
          {draft.kind === "token" && (
            <Field
              label={S.token}
              type="password"
              value={draft.token}
              hint={looksLikeHomeAssistant(draft.url) ? S.haHint : undefined}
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
