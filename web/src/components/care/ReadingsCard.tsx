import { type Range, relTime } from "@hydrocore/shared";
import { type Scope, useLatestReadings } from "../../api/careQueries";
import { strings } from "../../strings";
import { useCareLogger } from "./CareTiles";

type Targets = { ph?: Range; ec?: Range; water_c?: Range };
const ROWS = [
  { m: "ph", unit: undefined },
  { m: "ec", unit: "mS/cm" },
  { m: "water_c", unit: "°C" },
] as const;

/** pH, EC and water temperature against the targets, amber when out of range; "Manual · measured 3 d ago" (UI design §6.3). */
export function ReadingsCard({ scope, place, targets }: { scope: Scope; place: string; targets: Targets }) {
  const latest = useLatestReadings(scope);
  const { log, sheet } = useCareLogger();
  const data = latest.data ?? {};
  const times = Object.values(data).map((x) => x.time);
  const newest = times.sort().at(-1);
  return (
    <section className="kit-card card-section readings-card" aria-label={strings.readings.title}>
      <div className="section-h">
        <h2>{strings.readings.title}</h2>
        <button type="button" className="link-button" onClick={() => log({ scope, place, kind: "reading" })}>
          {strings.readings.log}
        </button>
      </div>
      {ROWS.map(({ m, unit }) => {
        const v = data[m]?.value;
        const range = targets[m];
        const out = v !== undefined && !!range && (v < range[0] || v > range[1]);
        return (
          <div key={m} className="reading-row" data-out={String(out)}>
            <span className="reading-label">{strings.readings.metric[m]}</span>
            <span className="muted tabular">
              {range ? strings.readings.range(range[0], range[1], unit) : strings.readings.noTarget}
            </span>
            <span className="reading-value tabular">
              {v !== undefined &&
                (out ? (
                  <span className="reading-dot" role="img" aria-label={strings.readings.outOfRange} />
                ) : (
                  <span className="reading-dot" aria-hidden="true" />
                ))}
              {v !== undefined ? <b>{v}</b> : <span className="muted">—</span>}
            </span>
          </div>
        );
      })}
      <p className="muted small">{newest ? strings.readings.measured(relTime(newest)) : strings.readings.none}</p>
      {sheet}
    </section>
  );
}
