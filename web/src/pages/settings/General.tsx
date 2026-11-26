import { useId, useMemo, useState } from "react";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { Segmented } from "../../components/kit";
import { errorText } from "../../components/SaveForm";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { APPEARANCES, type Appearance, getAppearance, setAppearance } from "../../theme";
import { AboutGroup } from "./About";

/** Appearance (this device), the home timezone, and About (version, changelog, release check). */
export function General() {
  const [appearance, setChoice] = useState<Appearance>(getAppearance);
  const choose = (a: Appearance) => {
    setAppearance(a);
    setChoice(a);
  };
  return (
    <>
      <div className="kit-card kit-card-pad settings-row">
        <span className="field-label">{strings.settings.appearance}</span>
        <Segmented
          label={strings.settings.appearance}
          value={appearance}
          onChange={choose}
          options={APPEARANCES.map((a) => ({ value: a, label: strings.settings.appearanceOptions[a] }))}
        />
      </div>
      <TimezoneRow />
      <DeveloperRow />
      <AboutGroup />
    </>
  );
}

/** The timezone days and "today" are counted in (design §7); wins over the server's TZ. */
function TimezoneRow() {
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const id = useId();
  const current = settings.data?.timezone ?? "";
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf("timeZone");
    return current && !all.includes(current) ? [current, ...all] : all;
  }, [current]);
  return (
    <div className="kit-card kit-card-pad settings-row">
      <label className="field-label" htmlFor={id}>
        {strings.settings.timezone}
      </label>
      <select
        id={id}
        value={current}
        disabled={!settings.data || save.isPending}
        onChange={(e) =>
          save.mutate(
            { timezone: e.target.value },
            {
              onSuccess: () => toast.show(strings.settings.timezoneSaved),
              onError: (err) => toast.show(errorText(err)),
            },
          )
        }
      >
        {zones.map((z) => (
          <option key={z} value={z}>
            {z.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Developer mode (M2): simulated nodes, test systems and the dev key scope. */
function DeveloperRow() {
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const on = settings.data?.developer_mode ?? false;
  return (
    <div className="kit-card kit-card-pad stack-tight">
      <Switch
        label={strings.developer.mode}
        on={on}
        disabled={!settings.data || save.isPending}
        onChange={(v) => save.mutate({ developer_mode: v }, { onError: (err) => toast.show(errorText(err)) })}
      />
      <small className="muted">{strings.developer.modeHint}</small>
    </div>
  );
}
