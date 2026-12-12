import type { EquipmentKind } from "@rhizel/shared";
import { strings } from "../../strings";
import { NumberField } from "../fields";
import { Segmented } from "../kit";
import { TimeField } from "../TimeField";
import { type LevelValues, levelProblems, levelSummary } from "./levelState";

const L = strings.gear.equipment.level;

/** A light's dim level: a number and a slider that move together. */
function Dim({ v, set, error }: { v: LevelValues; set: (v: LevelValues) => void; error?: string }) {
  const n = Number(v.level);
  return (
    <div className="level-dim">
      <NumberField
        label={L.dim}
        unit="%"
        value={v.level}
        invalid={Boolean(error)}
        hint={error}
        onChange={(level) => set({ ...v, level, answer: "" })}
      />
      <input
        type="range"
        className="level-slider"
        min={1}
        max={100}
        aria-label={L.dim}
        value={Number.isFinite(n) && n >= 1 && n <= 100 ? n : 100}
        onChange={(e) => set({ ...v, level: e.target.value, answer: "" })}
      />
    </div>
  );
}

/**
 * The equipment sheet's Level and schedule fold, for lights (dim level, on and off times), fans (a speed of so many)
 * and heaters (thermostat set point). The closed note says what is set.
 */
export function LevelSchedule({
  kind,
  v,
  set,
}: {
  kind: EquipmentKind;
  v: LevelValues;
  set: (v: LevelValues) => void;
}) {
  const p = levelProblems(kind, v);
  const scheduled = v.onAt !== "" && v.offAt !== "";
  return (
    <details className="gear-fold gear-more">
      <summary>
        <span>{L.title}</span>
        <small>{levelSummary(kind, v)}</small>
      </summary>
      <div className="gear-more-body">
        {kind === "light" && (
          <>
            <Dim v={v} set={set} error={p.level} />
            {scheduled ? (
              <div className="gear-two">
                <TimeField label={L.onAt} value={v.onAt} onSave={(onAt) => set({ ...v, onAt })} />
                <TimeField label={L.offAt} value={v.offAt} onSave={(offAt) => set({ ...v, offAt })} />
              </div>
            ) : null}
            {p.times && (
              <p className="form-error" role="alert">
                {p.times}
              </p>
            )}
            <button
              type="button"
              className="link-button"
              onClick={() => set(scheduled ? { ...v, onAt: "", offAt: "" } : { ...v, onAt: "06:00", offAt: "22:00" })}
            >
              {scheduled ? L.noSchedule : L.setSchedule}
            </button>
          </>
        )}
        {kind === "fan" && (
          <div className="gear-two">
            <NumberField
              label={L.speed}
              value={v.level}
              invalid={Boolean(p.level)}
              hint={p.level}
              onChange={(level) => set({ ...v, level, answer: "" })}
            />
            <NumberField
              label={L.speedOf}
              value={v.levelMax}
              invalid={Boolean(p.levelMax)}
              hint={p.levelMax ?? L.speedOfHint}
              onChange={(levelMax) => set({ ...v, levelMax, answer: "" })}
            />
          </div>
        )}
        {kind === "heater" && (
          <NumberField
            label={L.thermostat}
            unit="°C"
            decimal
            value={v.setpoint}
            invalid={Boolean(p.setpoint)}
            hint={p.setpoint}
            onChange={(setpoint) => set({ ...v, setpoint })}
          />
        )}
      </div>
    </details>
  );
}

/** "Is 40 W what it uses now, at 20 %?": the first level on gear that has watts. Save waits for the answer. */
export function FirstLevelQuestion({
  watts,
  levelText,
  fullWatts,
  usedAtLevel,
  answer,
  onChange,
}: {
  watts: number;
  levelText: string;
  /** What "yes" makes full power. */
  fullWatts: number;
  usedAtLevel: number;
  answer: "" | "yes" | "no";
  onChange: (a: "yes" | "no") => void;
}) {
  return (
    <div className="kit-card kit-card-pad stack-tight level-question">
      <b>{L.questionTitle(watts, levelText)}</b>
      <Segmented
        label={L.questionTitle(watts, levelText)}
        value={answer as "yes" | "no"}
        onChange={onChange}
        options={[
          { value: "yes", label: L.questionYes(levelText) },
          { value: "no", label: L.questionNo(watts) },
        ]}
      />
      {answer === "yes" && <p className="muted small">{L.questionYesHint(fullWatts)}</p>}
      {answer === "no" && <p className="muted small">{L.questionNoHint(usedAtLevel, levelText)}</p>}
    </div>
  );
}
