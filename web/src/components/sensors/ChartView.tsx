import type { EnvTarget, ExtMetric, SeriesRange, SeriesView, TargetMetric } from "@rhizel/shared";
import { measuredText, SERIES_RANGES } from "@rhizel/shared";
import { useState } from "react";
import { type EnvSeriesView, useEnvSeries } from "../../api/externalQueries";
import { useEntitySeries, useSystemSeries } from "../../api/sensorQueries";
import { strings } from "../../strings";
import { Segmented, useStoredChoice } from "../kit";
import { Skeleton } from "../Skeleton";
import { Chart } from "./Chart";
import { EnvSource } from "./EnvSource";

const T = strings.chart;

export type ChartSource =
  | { system_id: string; metric: TargetMetric }
  | { node_id: string; entity_id: string; label: string; unit: string | null }
  /** A place's light, temperature, humidity, plug watts...: device readings, with hand readings as dots. */
  | { env: { type: EnvTarget; id: string }; env_metric: ExtMetric; label: string; unit: string };

export const sourceLabel = (s: ChartSource) => ("metric" in s ? T.metric[s.metric] : s.label);
const sourceUnit = (s: ChartSource) => ("metric" in s ? T.unit[s.metric] : (s.unit ?? ""));

/** An env series as the chart draws one: the device's line, the grower's own readings as dots. */
function envSeries(e: EnvSeriesView, unit: string): SeriesView {
  const line = e.points.filter((p) => p.source === "device");
  const vals = line.map((p) => p.value);
  return {
    points: line.map((p) => [Date.parse(p.time), p.value]),
    binary: e.metric === "on",
    unit,
    stats: vals.length
      ? { min: Math.min(...vals), avg: vals.reduce((a, b) => a + b, 0) / vals.length, max: Math.max(...vals) }
      : null,
    manual: e.points.filter((p) => p.source === "hand").map((p) => [Date.parse(p.time), p.value]),
    care: [],
    gaps: [],
    limits: {},
    band: null,
  };
}

const when = (t: number) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t));

function useSeries(source: ChartSource, range: SeriesRange) {
  const sys = useSystemSeries(
    "metric" in source ? source.system_id : "",
    "metric" in source ? source.metric : "ph",
    range,
    "metric" in source,
  );
  const node = useEntitySeries(
    "node_id" in source ? source.node_id : "",
    "node_id" in source ? source.entity_id : "",
    range,
    "node_id" in source,
  );
  const env = useEnvSeries(
    "env" in source ? source.env : { type: "area", id: "" },
    "env" in source ? source.env_metric : "lux",
    range,
    "env" in source,
  );
  if ("env" in source) {
    const data = env.data ? envSeries(env.data, sourceUnit(source)) : undefined;
    return { data };
  }
  return "metric" in source ? sys : node;
}

/** One value's chart (M5a design §4): range chips, the chart, a legend and lowest / average / highest. */
export function ChartView({ source, height = 260 }: { source: ChartSource; height?: number }) {
  const [range, setRange] = useStoredChoice<SeriesRange>("rz-chart-range", "7d");
  const [at, setAt] = useState<{ t: number; v: number } | null>(null);
  const q = useSeries(source, range);
  const what = sourceLabel(source);
  const unit = sourceUnit(source);
  const s: SeriesView | undefined = q.data;
  const metric = "metric" in source ? source.metric : "env" in source ? source.env_metric : source.entity_id;
  const round = (v: number) => Number(measuredText(metric, v));
  const value = (v: number) => (s?.binary ? (v >= 0.5 ? "On" : "Off") : `${round(v)}${unit ? ` ${unit}` : ""}`);
  return (
    <div className="chart-view">
      <div className="chart-head">
        <span className="chart-readout muted small tabular" aria-live="polite">
          {at ? T.at(when(at.t), value(at.v)) : ""}
        </span>
        <Segmented
          label={T.rangeLabel}
          value={range}
          onChange={setRange}
          options={SERIES_RANGES.map((r) => ({ value: r, label: T.ranges[r] }))}
        />
      </div>
      {!s ? (
        <Skeleton kind="rows" rows={4} />
      ) : !s.points.length && !s.manual.length ? (
        <p className="muted chart-empty">{T.empty}</p>
      ) : s.points.length + s.manual.length < 2 ? (
        <p className="muted chart-empty">{T.onlyOne}</p>
      ) : (
        <Chart
          series={s}
          height={height}
          unit={unit}
          onHover={setAt}
          label={
            s.stats
              ? T.summary(what, T.ranges[range], round(s.stats.min), round(s.stats.max), unit)
              : `${what} over ${T.ranges[range]}`
          }
        />
      )}
      {s && (
        <div className="chart-legend small muted">
          {s.band && !s.binary && (
            <span className="chart-legend-item chart-legend-wide">
              <span className="chart-key-slot" aria-hidden="true">
                <i className="chart-key chart-key-band" />
              </span>
              {T.plantsLike(s.band[0], s.band[1], unit)}
            </span>
          )}
          {(s.limits.min !== undefined || s.limits.max !== undefined) && !s.binary && (
            <span className="chart-legend-item">
              <span className="chart-key-slot" aria-hidden="true">
                <i className="chart-key chart-key-limit" />
              </span>
              {T.limits}
            </span>
          )}
          {s.manual.length > 0 && (
            <span className="chart-legend-item">
              <span className="chart-key-slot" aria-hidden="true">
                <i className="chart-key chart-key-dot" />
              </span>
              {T.logged}
            </span>
          )}
          {s.care.length > 0 && (
            <span className="chart-legend-item">
              <span className="chart-key-slot" aria-hidden="true">
                <i className="chart-key chart-key-care" />
              </span>
              {T.care}
            </span>
          )}
          {s.gaps.length > 0 && (
            <span className="chart-legend-item">
              <span className="chart-key-slot" aria-hidden="true">
                <i className="chart-key chart-key-gap" />
              </span>
              {T.offline}
            </span>
          )}
        </div>
      )}
      {"env" in source && <EnvSource source={source} />}
      {s?.stats && !s.binary && (
        <div className="chart-stats">
          {(
            [
              [T.lowest, s.stats.min],
              [T.average, s.stats.avg],
              [T.highest, s.stats.max],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="chart-stat">
              <span className="muted small">{k}</span>
              <b className="tabular">{value(v)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
