import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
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
  /** This form's own words for a server error; undefined keeps the usual ones. */
  errorFor?: (err: ApiRequestError) => string | undefined;
  extraActions?: ReactNode;
  /** When used inside a Sheet/dialog, splits form body and submit action so actions sit in Sheet's pinned footer. */
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
};

export function errorText(err: unknown): string {
  if (err instanceof ApiRequestError) return strings.errors[err.code] ?? err.message;
  return strings.errors.internal;
}

/** A failed load, not a failed save: nothing was changed, so it says nothing about "your changes". */
export function loadErrorText(err: unknown): string {
  if (err instanceof ApiRequestError && err.code === "network") return strings.errors.loadNetwork;
  if (!(err instanceof ApiRequestError) || err.code === "internal") return strings.errors.loadInternal;
  return errorText(err);
}

/** Whole seconds left until `until` (ms since epoch), 0 once it has passed. */
const secondsLeft = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / 1000));

/**
 * A form that never loses input: on any error the values stay on screen with the error and a
 * "Try again" button. Edits need a connection: offline the button waits (the offline queue is for logs only).
 */
export function SaveForm<T>({
  initial,
  onSave,
  onSaved,
  render,
  submitLabel,
  canSubmit,
  errorFor,
  extraActions,
  renderLayout,
}: Props<T>) {
  const formId = useId();
  const [values, setValues] = useState<T>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A lockout (429 with Retry-After): a live countdown, and the button comes back when it ends.
  const [lockedUntil, setLockedUntil] = useState(0);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (lockedUntil === 0) return;
    const tick = () => {
      const left = secondsLeft(lockedUntil);
      setWait(left);
      if (left === 0) {
        setLockedUntil(0);
        setError(null);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [lockedUntil]);
  const locked = wait > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || locked || (canSubmit && !canSubmit(values))) return;
    setSaving(true);
    setError(null);
    try {
      const result = await onSave(values);
      setSaving(false);
      onSaved?.(result);
    } catch (err) {
      setSaving(false);
      setError((err instanceof ApiRequestError && errorFor?.(err)) || errorText(err));
      if (err instanceof ApiRequestError && err.retryAfterSec) {
        setError(strings.login.wait(err.retryAfterSec));
        setWait(err.retryAfterSec);
        setLockedUntil(Date.now() + err.retryAfterSec * 1000);
      }
    }
  }

  // Offline, an edit can't wait in the queue (design: offline queue): the button waits, the typing stays.
  const online = useOnline();
  const shownError = locked ? strings.login.wait(wait) : error;
  const label = saving
    ? strings.actions.saving
    : shownError
      ? strings.actions.tryAgain
      : (submitLabel ?? strings.actions.save);
  const submitButton = (
    <button
      type="submit"
      form={renderLayout ? formId : undefined}
      className="button-main"
      disabled={!online || saving || locked || (canSubmit ? !canSubmit(values) : false)}
    >
      {label}
    </button>
  );
  const body = (
    <form id={renderLayout ? formId : undefined} className="form" onSubmit={submit} noValidate>
      {render(values, setValues)}
      {renderLayout && (
        <button
          type="submit"
          tabIndex={-1}
          aria-hidden="true"
          hidden
          disabled={!online || saving || locked || (canSubmit ? !canSubmit(values) : false)}
        />
      )}
      {shownError && (
        <p className="form-error" role="alert">
          {/* A screen reader hears the lockout once, not every second of the countdown. */}
          {locked && <span className="visually-hidden">{error}</span>}
          <span aria-hidden={locked}>{shownError}</span>
        </p>
      )}
      {!renderLayout && (
        <div className="form-actions">
          {submitButton}
          {extraActions}
        </div>
      )}
      {!online && <p className="muted small form-offline">{strings.offline.editOffline}</p>}
    </form>
  );
  if (renderLayout) {
    return renderLayout(
      body,
      <>
        {extraActions}
        {submitButton}
      </>,
    );
  }
  return body;
}
