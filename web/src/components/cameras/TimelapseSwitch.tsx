import { strings } from "../../strings";
import { Switch } from "../Switch";

const S = strings.cameras.timelapse;

/** "Keep a timelapse" with its line, on the add form and the camera's page. */
export function TimelapseSwitch({
  on,
  line,
  onChange,
  disabled,
}: {
  on: boolean;
  line: string;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="switch-row">
      <span className="switch-row-text">
        <b>{S.keep}</b>
        <span className="muted small">{line}</span>
      </span>
      <Switch label={S.keep} on={on} onChange={onChange} disabled={disabled} />
    </div>
  );
}
