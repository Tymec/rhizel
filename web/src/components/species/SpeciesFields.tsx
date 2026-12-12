import { LIGHT_LEVELS, PLANT_ICONS, type PlantIconName } from "@rhizel/shared";
import { strings } from "../../strings";
import { NumberField, SelectField, TextArea } from "../fields";
import { PlantGlyph } from "../icons";
import { type ProfileDraft, RANGE_METRICS, type RangeMetric } from "./speciesDraft";

export function IconPicker({ value, onChange }: { value: PlantIconName; onChange: (v: PlantIconName) => void }) {
  return (
    <fieldset className="fieldset">
      <legend>{strings.species.icon}</legend>
      <div className="icon-picker">
        {PLANT_ICONS.map((i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === value}
            aria-label={strings.species.icons[i]}
            onClick={() => onChange(i)}
          >
            <PlantGlyph name={i} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** One stage's care values. `hide` leaves out metrics that don't apply (pH and EC for a plant grown in soil). */
export function ProfileFields({
  title,
  draft,
  set,
  hide = [],
}: {
  title: string;
  draft: ProfileDraft;
  set: (d: ProfileDraft) => void;
  hide?: readonly RangeMetric[];
}) {
  return (
    <details className="fieldset">
      <summary>{title}</summary>
      {RANGE_METRICS.filter((m) => !hide.includes(m)).map((m) => (
        <div key={m} className="row-2">
          <NumberField
            decimal
            label={`${strings.species.metrics[m]} ${strings.species.min}`}
            value={draft.ranges[m][0]}
            onChange={(v) => set({ ...draft, ranges: { ...draft.ranges, [m]: [v, draft.ranges[m][1]] } })}
          />
          <NumberField
            decimal
            label={`${strings.species.metrics[m]} ${strings.species.max}`}
            value={draft.ranges[m][1]}
            onChange={(v) => set({ ...draft, ranges: { ...draft.ranges, [m]: [draft.ranges[m][0], v] } })}
          />
        </div>
      ))}
      <NumberField
        label={strings.species.fertilizeEvery}
        value={draft.fertilize_every_days}
        onChange={(v) => set({ ...draft, fertilize_every_days: v })}
      />
      <SelectField label={strings.species.light} value={draft.light} onChange={(light) => set({ ...draft, light })}>
        <option value="">{strings.species.none}</option>
        {LIGHT_LEVELS.map((l) => (
          <option key={l} value={l}>
            {strings.species.lights[l]}
          </option>
        ))}
      </SelectField>
      <TextArea label={strings.species.notes} value={draft.notes} onChange={(notes) => set({ ...draft, notes })} />
    </details>
  );
}
