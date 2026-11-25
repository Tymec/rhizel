import { type FormEvent, type ReactNode, useState } from "react";
import { ApiRequestError } from "../api/client";
import { useOnline } from "../offline/online";
import { strings } from "../strings";

type Props<T> = {
  initial: T;
  onSave: (values: T) => Promise<unknown>;
  onSaved?: (result: unknown) => void;
  render: (values: T, set: (values: T) => void) => ReactNode;
  submitLabel?: string;
  /** Keeps submit disabled while it returns false (e.g. live validation errors). */
  canSubmit?: (values: T) => boolean;
  extraActions?: ReactNode;
};

export function errorText(err: unknown): string {
  if (err instanceof ApiRequestError) return strings.errors[err.code] ?? err.message;
  return strings.errors.internal;
}

/**
 * A form that never loses input: on any error the values stay on screen with the error and a
 * "Try again" button. Edits need a connection: offline the button waits (the offline queue is for logs only).
 */
export function SaveForm<T>({ initial, onSave, onSaved, render, submitLabel, canSubmit, extraActions }: Props<T>) {
  const [values, setValues] = useState<T>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || (canSubmit && !canSubmit(values))) return;
    setSaving(true);
    setError(null);
    try {
      const result = await onSave(values);
      setSaving(false);
      onSaved?.(result);
    } catch (err) {
      setSaving(false);
      setError(errorText(err));
    }
  }

  // Offline, an edit can't wait in the queue (design: offline queue): the button waits, the typing stays.
  const online = useOnline();
  const label = saving
    ? strings.actions.saving
    : error
      ? strings.actions.tryAgain
      : (submitLabel ?? strings.actions.save);
  return (
    <form className="form" onSubmit={submit} noValidate>
      {render(values, setValues)}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="submit"
          className="button-main"
          disabled={!online || saving || (canSubmit ? !canSubmit(values) : false)}
        >
          {label}
        </button>
        {extraActions}
      </div>
      {!online && <p className="muted small form-offline">{strings.offline.editOffline}</p>}
    </form>
  );
}
