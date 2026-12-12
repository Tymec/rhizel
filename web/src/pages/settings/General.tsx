import { LIGHT_DISPLAYS } from "@rhizel/shared";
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

const SWATCHES: Record<Palette, readonly [string, string, string]> = {
  default: ["#191d1a", "#7dbb98", "#242925"],
  terracotta: ["#1d1a17", "#7ec89a", "#e3955d"],
  slate: ["#151f2d", "#4ade9e", "#2a3b52"],
  moss: ["#13281c", "#7ce89e", "#294c37"],
  espresso: ["#241e19", "#8ad49e", "#41372e"],
  heather: ["#271f26", "#d2a9cb", "#46394a"],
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
          <div className="photo-fit-grid" role="radiogroup" aria-label={strings.settings.photos}>
            {PHOTO_FITS.map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={fit === f}
                className="photo-fit-card"
                onClick={() => chooseFit(f)}
              >
                <span className="photo-fit-frame" data-fit={f} aria-hidden="true">
                  <PhotoFitPreview stretch={f === "stretch"} />
                </span>
                <span className="photo-fit-name">{strings.settings.photoFitOptions[f]}</span>{" "}
                <span className="photo-fit-sub">{strings.settings.photoFitSubs[f]}</span>
              </button>
            ))}
          </div>
        </div>
        <LightRow />
      </div>
      <TimezoneRow />
      <DeveloperRow />
    </>
  );
}

/** Which light measure the app shows: lux, DLI or both. Display only: readings are kept as lux. */
function LightRow() {
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const value = settings.data?.light_display ?? "lux";
  return (
    <div className="settings-row settings-row-sep">
      <span className="field-label">
        {strings.settings.light}
        <small className="muted photo-fit-hint">{strings.settings.lightHint}</small>
      </span>
      <Segmented
        label={strings.settings.light}
        value={value}
        onChange={(light_display) => save.mutate({ light_display }, { onError: (err) => toast.show(errorText(err)) })}
        options={LIGHT_DISPLAYS.map((d) => ({ value: d, label: strings.light[d] }))}
      />
    </div>
  );
}

/** Wide 16:10 botanical scene with edge markers so Fill crops edges, Fit letterboxes in --bg, and Stretch fills the square. */
function PhotoFitPreview({ stretch }: { stretch?: boolean }) {
  return (
    <svg viewBox="0 0 80 50" preserveAspectRatio={stretch ? "none" : undefined} aria-hidden="true" focusable="false">
      <rect width="80" height="50" fill="var(--soft)" />
      <rect y="36" width="80" height="14" fill="var(--surface-2)" opacity="0.55" />
      <path
        d="M5 10V5h5M70 5h5v5M5 40v5h5M70 45h5v-5"
        fill="none"
        stroke="var(--accent)"
        strokeOpacity="0.45"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M11 33c-3 0-5-2.2-5-5.2 3.2 0 5 2 5 5.2z" fill="var(--accent)" opacity="0.4" />
      <path d="M69 31c3 0 5-2.2 5-5.2-3.2 0-5 2-5 5.2z" fill="var(--accent)" opacity="0.4" />
      <path d="M40 41V16" fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M40 31c-7.5 0-12.5-4.5-12.5-11 5.5 0 12.5 3.8 12.5 11z" fill="var(--accent)" />
      <path d="M40 25c7.5 0 12.5-4.5 12.5-11-5.5 0-12.5 3.8-12.5 11z" fill="var(--accent)" />
      <path d="M32.5 41h15" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
    </svg>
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
