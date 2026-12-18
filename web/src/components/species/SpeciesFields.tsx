import { LIGHT_LEVELS, PLANT_ICONS, type PlantIconName } from "@rhizel/shared";
import { strings } from "../../strings";
import { NumberField, SelectField, TextArea } from "../fields";
import { PlantGlyph } from "../icons";
import { dryPctValid, type ProfileDraft, RANGE_METRICS, type RangeMetric } from "./speciesDraft";

/** `plain` leaves the card frame out: a label and the icons, for a form that already sits in a fold. */
export function IconPicker({
  value,
  onChange,
  plain = false,
}: {
  value: PlantIconName;
  onChange: (v: PlantIconName) => void;
  plain?: boolean;
}) {
  const icons = (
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
  );
  if (plain)
    return (
      <div className="field" role="group" aria-label={strings.species.icon}>
        <span className="field-label">{strings.species.icon}</span>
        {icons}
      </div>
    );
  return (
    <fieldset className="fieldset">
      <legend>{strings.species.icon}</legend>
      {icons}
    </fieldset>
  );
}

/**
 * One stage's care values. `hide` leaves out metrics that don't apply (pH and EC for a plant grown in soil); without
 * `extras` the feeding, light and notes fields are left out too (the short form shows them already).
 */
export function ProfileFields({
  title,
  draft,
  set,
  hide = [],
  extras = true,
}: {
  title: string;
  draft: ProfileDraft;
  set: (d: ProfileDraft) => void;
  hide?: readonly RangeMetric[];
  extras?: boolean;
}) {
  const dryOk = dryPctValid(draft.dry_pct);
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
      {extras && (
        <>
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
          <NumberField
            label={strings.species.dryAt}
            hint={dryOk ? strings.species.dryAtHint : strings.species.dryAtInvalid}
            invalid={!dryOk}
            value={draft.dry_pct}
            onChange={(v) => set({ ...draft, dry_pct: v })}
          />
          <TextArea label={strings.species.notes} value={draft.notes} onChange={(notes) => set({ ...draft, notes })} />
        </>
      )}
    </details>
  );
}
