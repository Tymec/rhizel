import { cameraUrlProblem } from "@rhizel/shared";
import { type FormEvent, useId, useState } from "react";
import type { useSetCameraOptions } from "../../api/cameraQueries";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";

const S = strings.cameras.options;

/** The address of the page where the camera's own timelapse is watched: add, change or remove it. */
export function LinkSheet({
  name,
  link,
  save,
  onClose,
}: {
  name: string;
  link: string | null;
  save: ReturnType<typeof useSetCameraOptions>;
  onClose: () => void;
}) {
  const online = useOnline();
  const formId = useId();
  const fieldId = useId();
  const [url, setUrl] = useState(link ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const send = (timelapse_link: string | null) => save.mutate({ timelapse_link }, { onSuccess: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!online || save.isPending) return;
    const wrong = cameraUrlProblem(url.trim());
    setProblem(wrong);
    if (!wrong) send(url.trim());
  };
  const error = problem ?? (save.error ? errorText(save.error) : null);
  return (
    <Sheet
      open
      title={S.own}
      sub={name}
      onClose={onClose}
      footer={
        <button
          type="submit"
          form={formId}
          className="button-main"
          disabled={!online || url.trim() === "" || save.isPending}
        >
          {save.isPending ? strings.actions.saving : strings.actions.save}
        </button>
      }
    >
      <form id={formId} className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor={fieldId} className="field-req">
            {S.linkLabel}
          </label>
          <input
            id={fieldId}
            type="url"
            required
            aria-describedby={`${fieldId}-hint`}
            inputMode="url"
            autoCapitalize="none"
            value={url}
            aria-invalid={problem !== null || undefined}
            onChange={(e) => {
              setUrl(e.target.value);
              setProblem(null);
            }}
          />
          <small id={`${fieldId}-hint`} className="muted">
            {S.linkHint}
          </small>
        </div>
        <p className="muted small">{S.linkNote}</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!online && <p className="muted small">{strings.offline.editOffline}</p>}
        {link && (
          <button
            type="button"
            className="link-button danger-text sheet-remove"
            disabled={!online || save.isPending}
            onClick={() => send(null)}
          >
            {S.removeLink}
          </button>
        )}
      </form>
    </Sheet>
  );
}
