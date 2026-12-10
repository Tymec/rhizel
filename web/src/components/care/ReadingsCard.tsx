import { measuredText, outOfRange, type Range, relTime } from "@rhizel/shared";
import { type Scope, useLatestReadings } from "../../api/careQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { agoText } from "../nodes/nodeWords";
import { useCareLogger } from "./CareTiles";

type Targets = { ph?: Range; ec?: Range; water_c?: Range };
const ROWS = [
  { m: "ph", unit: undefined },
  { m: "ec", unit: "mS/cm" },
  { m: "water_c", unit: "°C" },
] as const;

/**
 * pH, EC and water temperature against the targets, amber when out of range; "Manual · measured 3 d ago" (UI design
 * §6.3). With `onPick`, each row opens its chart (M5a); `picked` marks the one open.
 */
export function ReadingsCard({
  scope,
  place,
  targets,
  onPick,
  picked,
}: {
  scope: Scope;
  place: string;
  targets: Targets;
  onPick?: (metric: "ph" | "ec" | "water_c") => void;
  picked?: string | null;
}) {
  const latest = useLatestReadings(scope);
  const { log, sheet } = useCareLogger();
  const data = latest.data ?? {};
  const times = Object.values(data).map((x) => x.time);
  const hasNode = Object.values(data).some((x) => x.source === "node");
  const newest = times.sort().at(-1);
  return (
    <section className="stack-tight" aria-label={strings.readings.title}>
      <div className="section-h">
        <h2>{strings.readings.title}</h2>
        <button type="button" className="link-button" onClick={() => log({ scope, place, kind: "reading" })}>
          {strings.readings.log}
        </button>
      </div>
      <div className="kit-card readings-card">
        {ROWS.map(({ m, unit }) => {
          const r = data[m];
          const v = r?.value;
          const range = targets[m];
          const out = v !== undefined && outOfRange(v, range);
          const target = range ? strings.readings.range(range[0], range[1], unit) : strings.readings.noTarget;
          // Where the value came from, when nodes are involved (M2): "node · 2 min ago" or "you · yesterday".
          const from =
            r?.source === "node"
              ? strings.nodes.card.fromNode(agoText(r.time))
              : r?.source === "manual" && hasNode
                ? strings.nodes.card.fromYou(agoText(r.time))
                : null;
          const inner = (
            <>
              <span className="reading-main">
                <span className="reading-label">{strings.readings.metric[m]}</span>
                <span className="reading-sub muted small tabular">{from ? `${from} · ${target}` : target}</span>
              </span>
              <span className="reading-value tabular">
                {v !== undefined &&
                  (out ? (
                    <span className="reading-dot" role="img" aria-label={strings.readings.outOfRange} />
                  ) : (
                    <span className="reading-dot" aria-hidden="true" />
                  ))}
                {v !== undefined ? <b>{measuredText(m, v, range)}</b> : <span className="muted">—</span>}
                {onPick && <Icon name="forward" size={16} className="kit-row-chevron" />}
              </span>
            </>
          );
          return onPick ? (
            <button
              key={m}
              type="button"
              className="reading-row reading-row-button"
              data-out={String(out)}
              data-stale={r?.stale ? "true" : undefined}
              aria-pressed={picked === m}
              aria-label={strings.chart.open(strings.chart.metric[m])}
              onClick={() => onPick(m)}
            >
              {inner}
            </button>
          ) : (
            <div key={m} className="reading-row" data-out={String(out)} data-stale={r?.stale ? "true" : undefined}>
              {inner}
            </div>
          );
        })}
        {!hasNode && (
          <p className="readings-foot muted small">
            {newest ? strings.readings.measured(relTime(newest)) : strings.readings.none}
          </p>
        )}
      </div>
      {sheet}
    </section>
  );
}
