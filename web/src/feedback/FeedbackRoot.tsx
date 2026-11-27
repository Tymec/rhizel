import { useEffect, useRef, useState } from "react";
import { useSettings } from "../api/careQueries";
import { strings } from "../strings";
import { capture } from "./capture";
import { startConsoleLog } from "./consoleLog";
import { FeedbackSheet } from "./FeedbackSheet";
import { FeedbackIcon } from "./icons";
import { useFeedbackTriggers } from "./useShake";
import "./feedback.css";

const F = strings.feedback;

type Open = { shot: Blob | null; captureError?: string };

/** Why the capture failed, in words: an Error's message, else a plain reason (with the event's type, if any). */
function captureReason(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (err instanceof Event && err.type) return `${F.couldntDraw} (${err.type})`;
  return F.couldntDraw;
}

/** Developer mode only: the floating button, the console catcher, and the sheet the button opens. */
export function FeedbackRoot() {
  const on = useSettings().data?.developer_mode === true;
  const [open, setOpen] = useState<Open | null>(null);
  const [taking, setTaking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  // A second tap can land before the busy state renders.
  const busy = useRef(false);

  useEffect(() => (on ? startConsoleLog() : undefined), [on]);
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [open]);

  async function take() {
    if (busy.current) return;
    busy.current = true;
    setTaking(true);
    try {
      setOpen({ shot: await capture() });
    } catch (err) {
      setOpen({ shot: null, captureError: captureReason(err) });
    } finally {
      busy.current = false;
      setTaking(false);
    }
  }

  useFeedbackTriggers(on && !open, () => void take());

  if (!on) return null;

  if (open)
    return (
      <FeedbackSheet
        shot={open.shot}
        captureError={open.captureError}
        onClose={() => {
          refocus.current = true;
          setOpen(null);
        }}
      />
    );
  return (
    <button
      ref={button}
      type="button"
      className="fb-button"
      data-feedback-ignore=""
      aria-label={F.button}
      title={taking ? F.taking : F.button}
      aria-busy={taking || undefined}
      onClick={() => void take()}
    >
      <FeedbackIcon />
    </button>
  );
}
