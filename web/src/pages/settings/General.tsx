import { useId, useMemo, useState } from "react";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { Segmented } from "../../components/kit";
import { errorText } from "../../components/SaveForm";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { requestShakePermission } from "../../feedback/useShake";
import { strings } from "../../strings";
import {
  APPEARANCES,
  type Appearance,
  getAppearance,
  getPalette,
  getPhotoFit,
  PALETTES,
  type Palette,
  PHOTO_FITS,
  type PhotoFit,
  setAppearance,
  setPalette,
  setPhotoFit,
} from "../../theme";
import { AboutGroup } from "./About";

const SWATCHES: Record<Palette, readonly [string, string, string]> = {
  default: ["#191d1a", "#7dbb98", "#242925"],
  terracotta: ["#1d1a17", "#7ec89a", "#e3955d"],
  slate: ["#151f2d", "#4ade9e", "#2a3b52"],
  moss: ["#13281c", "#7ce89e", "#294c37"],
  espresso: ["#241e19", "#8ad49e", "#41372e"],
};

/** Appearance and color scheme (this device), the home timezone, and About (version, changelog, release check). */
export function General() {
  const [appearance, setChoice] = useState<Appearance>(getAppearance);
  const [palette, setPaletteChoice] = useState<Palette>(getPalette);
  const choose = (a: Appearance) => {
    setAppearance(a);
    setChoice(a);
  };
  const [fit, setFitChoice] = useState<PhotoFit>(getPhotoFit);
  const chooseFit = (f: PhotoFit) => {
    setPhotoFit(f);
    setFitChoice(f);
  };
  const choosePalette = (p: Palette) => {
    setPalette(p);
    setPaletteChoice(p);
  };
  return (
    <>
      <div className="kit-card kit-card-pad settings-appearance">
        <div className="settings-row">
          <span className="field-label">{strings.settings.appearance}</span>
          <Segmented
            label={strings.settings.appearance}
            value={appearance}
            onChange={choose}
            options={APPEARANCES.map((a) => ({ value: a, label: strings.settings.appearanceOptions[a] }))}
          />
        </div>
        <div className="settings-row settings-row-sep">
          <span className="field-label">{strings.settings.colorScheme}</span>
          <div className="palette-grid" role="radiogroup" aria-label={strings.settings.colorScheme}>
            {PALETTES.map((p) => {
              const [bg, accent, hi] = SWATCHES[p];
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={palette === p}
                  className="palette-card"
                  onClick={() => choosePalette(p)}
                >
                  <span className="palette-swatch" style={{ background: bg }} aria-hidden="true">
                    <span className="palette-dot" style={{ background: accent }} />
                    <span className="palette-dot" style={{ background: hi }} />
                  </span>
                  <span className="palette-name">{strings.settings.colorSchemes[p]}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="settings-row settings-row-sep">
          <span className="field-label">
            {strings.settings.photos}
            <small className="muted photo-fit-hint">{strings.settings.photosHint}</small>
          </span>
          <Segmented
            label={strings.settings.photos}
            value={fit}
            onChange={chooseFit}
            options={PHOTO_FITS.map((f) => ({ value: f, label: strings.settings.photoFitOptions[f] }))}
          />
        </div>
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
    <div className="kit-card">
      <div className="kit-row">
        <span className="kit-row-main">
          <span className="kit-row-title">{strings.developer.mode}</span>
          <span className="kit-row-sub">{strings.developer.modeHint}</span>
        </span>
        <Switch
          label={strings.developer.mode}
          on={on}
          disabled={!settings.data || save.isPending}
          onChange={(v) => {
            if (v) void requestShakePermission();
            save.mutate({ developer_mode: v }, { onError: (err) => toast.show(errorText(err)) });
          }}
        />
      </div>
    </div>
  );
}
