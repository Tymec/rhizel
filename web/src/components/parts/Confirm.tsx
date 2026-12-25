import { useId } from "react";
import { strings } from "../../strings";
import { Sheet } from "../Sheet";
import { Button } from "./Button";

/** The last step before something is removed, ended or closed. The only place with a red button. */
export function Confirm({
  title,
  text,
  ok,
  busy,
  blocked,
  error,
  onOk,
  onClose,
}: {
  title: string;
  text: string;
  /** What the red button does, in one word: Remove, End, Retire. */
  ok: string;
  busy?: boolean;
  /** Why it can't be done right now. */
  blocked?: string;
  /** Why it didn't work. */
  error?: string;
  onOk: () => void;
  onClose: () => void;
}) {
  const about = useId();
  const why = useId();
  return (
    <Sheet
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button
            look="danger"
            disabled={busy || Boolean(blocked)}
            aria-describedby={blocked ? `${about} ${why}` : about}
            onClick={onOk}
          >
            {ok}
          </Button>
          <Button onClick={onClose}>{strings.actions.cancel}</Button>
        </>
      }
    >
      <p id={about}>{text}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {blocked && (
        <p id={why} className="notice-warn">
          {blocked}
        </p>
      )}
    </Sheet>
  );
}
