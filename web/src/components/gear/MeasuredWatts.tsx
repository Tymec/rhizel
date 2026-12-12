import type { EquipmentKind, EquipmentView } from "@rhizel/shared";
import { usedWattsPreview } from "../../energy";
import { strings } from "../../strings";
import { NumberField, num } from "../fields";
import { levelWord } from "./gearState";
import { type LevelValues, levelFraction } from "./levelState";

const M = strings.gear.equipment.measured;
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * "I measured it": watts read from a plug meter at the level it is at now. After it is set the line says what was
 * measured and what that makes at the level in the field; "Measure again" clears it.
 */
export function MeasuredWatts({
  kind,
  v,
  set,
  equipment,
}: {
  kind: EquipmentKind;
  v: LevelValues;
  set: (v: LevelValues) => void;
  equipment?: EquipmentView;
}) {
  const typed = num(v.measured);
  const valid = typed !== undefined && Number.isFinite(typed) && typed > 0;
  const frac = levelFraction(kind, v);
  const max = kind === "light" ? 100 : Number(v.levelMax);
  const now = frac === null ? null : { level: Number(v.level), max };
  // At what level it was measured: what the server kept when the typed watts are the saved ones, else the field now.
  const savedLevel = equipment?.measured_watts === typed ? (equipment?.measured_level ?? null) : null;
  const measuredAt = savedLevel ?? now?.level ?? null;
  const atText = measuredAt === null ? null : levelWord(measuredAt, kind === "fan" ? max : null);
  if (v.measuredOpen)
    return (
      <div className="stack-tight">
        <NumberField
          label={M.field}
          unit="W"
          decimal
          value={v.measured}
          invalid={v.measured !== "" && !valid}
          hint={v.measured !== "" && !valid ? M.bad : M.hint}
          onChange={(measured) => set({ ...v, measured })}
        />
        <button
          type="button"
          className="link-button"
          disabled={!valid}
          onClick={() => set({ ...v, measuredOpen: false })}
        >
          {M.done}
        </button>
      </div>
    );
  if (!valid)
    return (
      <button type="button" className="link-button" onClick={() => set({ ...v, measuredOpen: true })}>
        {M.link}
      </button>
    );
  const sameLevel = now !== null && measuredAt === now.level;
  const used =
    !sameLevel && now !== null && measuredAt !== null
      ? usedWattsPreview({
          watts: null,
          level: now.level,
          levelMax: now.max,
          measuredWatts: typed,
          measuredLevel: measuredAt,
        })
      : null;
  return (
    <div className="kit-card kit-card-pad stack-tight">
      <b>{M.line(typed, atText)}</b>
      <p className="muted small">
        {used === null || now === null
          ? M.previewPlain
          : M.preview(round1(used), levelWord(now.level, kind === "fan" ? now.max : null))}
      </p>
      <button type="button" className="link-button" onClick={() => set({ ...v, measured: "", measuredOpen: true })}>
        {M.again}
      </button>
    </div>
  );
}
