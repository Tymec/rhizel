import { EXT_MESSAGES, EXT_METRIC_INFO, EXT_METRICS, type ExtMetric } from "@rhizel/shared";
import { useEffect, useState } from "react";
import { type PreviewBody, usePreview } from "../../api/externalQueries";
import { strings } from "../../strings";
import { Fold } from "../Fold";
import { num, str, TextField } from "../fields";
import { Sheet } from "../Sheet";
import { metricText } from "./externalWords";
import { type Place, PlaceSelect } from "./PlaceSelect";

const X = strings.external;
const R = X.reading;

/** A reading while the device sheet is open; saved with the device. */
export type DraftReading = {
  key: string;
  id?: string;
  path: string;
  metric: ExtMetric | null;
  place: Place | null;
  scale: number;
  offset: number;
  alert_min: number | null;
  alert_max: number | null;
  /** What it showed when last heard, for the list row. */
  shown: string | null;
};

function useDebounced<T>(v: T, ms = 300): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

const fieldNum = (s: string): number | null | "bad" => {
  if (s.trim() === "") return null;
  const n = num(s);
  return n === undefined || !Number.isFinite(n) ? "bad" : n;
};

/** One reading: what it is, where it goes, a live "Shows as", Adjust, and limits where they apply. */
export function ReadingSheet({
  reading,
  deviceName,
  source,
  words,
  onDone,
  onRemove,
  onClose,
}: {
  reading: DraftReading;
  deviceName: string;
  /** What to read it from: the device's topic, or the message just heard (when it fits). */
  source: { topic: string } | { payload: string };
  words: { on: string[]; off: string[] };
  onDone: (r: DraftReading) => void;
  /** Left out for a reading not added yet: closing the sheet drops it. */
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [metric, setMetric] = useState<ExtMetric | null>(reading.metric);
  const [place, setPlace] = useState<Place | null>(reading.place);
  const [path, setPath] = useState(reading.path);
  const [scale, setScale] = useState(String(reading.scale));
  const [offset, setOffset] = useState(String(reading.offset));
  const [min, setMin] = useState(str(reading.alert_min));
  const [max, setMax] = useState(str(reading.alert_max));
  const info = metric ? EXT_METRIC_INFO[metric] : null;
  const sc = fieldNum(scale);
  const off = fieldNum(offset);
  const lo = fieldNum(min);
  const hi = fieldNum(max);
  const adjustOk = sc !== "bad" && sc !== null && off !== "bad";
  const limitsOk = lo !== "bad" && hi !== "bad" && !(lo !== null && hi !== null && lo >= hi);
  const placeOk = place === null || (metric !== null && (info!.targets as readonly string[]).includes(place.type));

  const body: PreviewBody | null = useDebounced(
    metric && adjustOk
      ? {
          ...source,
          path,
          metric,
          scale: sc as number,
          offset: (off as number | null) ?? 0,
          ...(metric === "on" ? { on_words: words.on, off_words: words.off } : {}),
        }
      : null,
  );
  const preview = usePreview(body);
  const p = preview.data;
  const ready = metric !== null && placeOk && adjustOk && limitsOk;

  const done = () => {
    if (!ready || metric === null) return;
    onDone({
      ...reading,
      metric,
      path,
      place,
      scale: sc as number,
      offset: (off as number | null) ?? 0,
      alert_min: info!.limits ? lo : null,
      alert_max: info!.limits ? hi : null,
      shown: p?.value != null ? metricText(metric, p.value) : reading.shown,
    });
  };
  return (
    <Sheet
      open
      title={metric ? X.metrics[metric] : R.title}
      sub={R.sub(deviceName, reading.path)}
      onClose={onClose}
      footer={
        <button type="button" className="button-main" disabled={!ready} onClick={done}>
          {R.done}
        </button>
      }
    >
      <div className="stack ext-body">
        <fieldset className="ext-metrics">
          <legend className="field-label">{R.whatItIs}</legend>
          <div className="chip-row">
            {EXT_METRICS.map((m) => (
              <button
                key={m}
                type="button"
                className="chip-button"
                aria-pressed={metric === m}
                onClick={() => {
                  setMetric(m);
                  if (place && !(EXT_METRIC_INFO[m].targets as readonly string[]).includes(place.type)) setPlace(null);
                }}
              >
                {X.metrics[m]}
              </button>
            ))}
          </div>
        </fieldset>
        {metric === null && <p className="muted small">{X.device.unreadable(reading.path)}</p>}
        <PlaceSelect metric={metric} value={place} onChange={setPlace} />
        {!placeOk && metric && <p className="form-error">{EXT_MESSAGES.pairing(metric)}</p>}
        <div
          className="ext-shows"
          data-state={p?.error ? "error" : undefined}
          role="status"
          aria-live="polite"
          aria-label={R.showsAs}
        >
          <span className="muted">{R.showsAs}</span>
          <b className="tabular">
            {!metric
              ? R.noValueYet
              : p?.error
                ? p.error
                : p?.value != null
                  ? metricText(metric, p.value)
                  : preview.isFetching
                    ? R.nowChecking
                    : R.noValueYet}
          </b>
        </div>
        {metric === "lux" && <p className="muted small">{R.noLimitsLux}</p>}
        <Fold
          label={R.adjust}
          meta={R.adjustMeta(sc === "bad" || sc === null ? 1 : sc, off === "bad" || off === null ? 0 : off)}
        >
          <div className="stack">
            <TextField label={R.path} className="ext-mono" hint={R.pathHint} value={path} onChange={setPath} />
            <div className="two-fields">
              <TextField
                label={R.multiplyBy}
                inputMode="decimal"
                value={scale}
                onChange={setScale}
                invalid={sc === "bad" || sc === null}
                hint={sc === "bad" || sc === null ? R.numberBad : undefined}
              />
              <TextField
                label={R.add}
                inputMode="decimal"
                value={offset}
                onChange={setOffset}
                invalid={off === "bad"}
                hint={off === "bad" ? R.numberBad : undefined}
              />
            </div>
            <small className="muted">{R.adjustHint}</small>
          </div>
        </Fold>
        {info?.limits && (
          <Fold
            label={R.limitsFold}
            meta={
              (lo !== null && lo !== "bad") || (hi !== null && hi !== "bad")
                ? R.limitsMeta(lo === "bad" ? null : lo, hi === "bad" ? null : hi, info.unit)
                : undefined
            }
          >
            <div className="stack">
              <div className="two-fields">
                <TextField
                  label={R.from}
                  inputMode="decimal"
                  unit={info.unit}
                  value={min}
                  onChange={setMin}
                  invalid={lo === "bad"}
                />
                <TextField
                  label={R.to}
                  inputMode="decimal"
                  unit={info.unit}
                  value={max}
                  onChange={setMax}
                  invalid={hi === "bad"}
                />
              </div>
              {lo !== null && hi !== null && lo !== "bad" && hi !== "bad" && lo >= hi && (
                <p className="form-error">{EXT_MESSAGES.limitOrder}</p>
              )}
              <small className="muted">{metric === "rh" ? R.limitsHintHumidity : R.limitsHint}</small>
            </div>
          </Fold>
        )}
        {onRemove && (
          <button type="button" className="link-button danger-text sheet-remove" onClick={onRemove}>
            {R.remove}
          </button>
        )}
      </div>
    </Sheet>
  );
}
