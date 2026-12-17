import {
  PRODUCT_ROLES,
  PRODUCT_UNITS,
  type ProductInput,
  type ProductPatch,
  type ProductRole,
  type ProductUnit,
  type ProductView,
  SPECIES_STAGES,
  type SpeciesStage,
  smallUnit,
} from "@rhizel/shared";
import type { ReactNode } from "react";
import { useCreateProduct, usePatchProduct } from "../../api/gearQueries";
import { aliasesChanged } from "../../lib/aliases";
import { strings } from "../../strings";
import { ItsPrice, type PricePick, pickOk, typedMinor } from "../costs/ItsPrice";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../fields";
import { OtherNames } from "../OtherNames";
import { SaveForm } from "../SaveForm";

const S = strings.gear;

type Values = {
  name: string;
  role: ProductRole;
  unit: ProductUnit;
  size: string;
  dose: string;
  byStage: Partial<Record<SpeciesStage, string>>;
  stagesOpen: boolean;
  notes: string;
  /** A new product's price: "type" or "none" (it has no purchases yet). */
  pick: PricePick;
  typed: string;
  /** Other names; only an existing product's are edited here. */
  aliases: string[];
};

const fromProduct = (p?: ProductView): Values => ({
  name: p?.name ?? "",
  role: p?.product_role ?? "nutrient",
  unit: p?.unit ?? "ml",
  size: str(p?.container?.size),
  dose: str(p?.dose_per_l),
  byStage: Object.fromEntries(Object.entries(p?.dose_by_stage ?? {}).map(([k, v]) => [k, String(v)])),
  stagesOpen: Object.keys(p?.dose_by_stage ?? {}).length > 0,
  notes: p?.notes ?? "",
  pick: "none",
  typed: "",
  aliases: p?.aliases ?? [],
});

const stageMap = (v: Values) =>
  Object.fromEntries(
    SPECIES_STAGES.filter((s) => v.byStage[s] !== undefined).map((s) => [s, num(v.byStage[s] ?? "") ?? Number.NaN]),
  ) as Partial<Record<SpeciesStage, number>>;

const validNumber = (s: string | undefined) => s === undefined || s.trim() === "" || Number.isFinite(num(s));
const valid = (v: Values) => {
  const size = num(v.size);
  const stages = Object.values(v.byStage);
  return (
    v.name.trim() !== "" &&
    size !== undefined &&
    Number.isFinite(size) &&
    size > 0 &&
    validNumber(v.dose) &&
    stages.every((s) => s !== undefined && s.trim() !== "" && Number.isFinite(num(s)))
  );
};

function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="gear-chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="chip-button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Add or edit a product: what it is, how big the container is, and (optionally) how much to use per litre. */
export function ProductForm({
  product,
  onDone,
  renderLayout,
}: {
  product?: ProductView;
  onDone: (p: ProductView) => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const create = useCreateProduct();
  const patch = usePatchProduct(product?.id ?? "");
  const initial = fromProduct(product);
  return (
    <SaveForm
      initial={initial}
      submitLabel={S.form.save}
      renderLayout={renderLayout}
      canSubmit={(v) => valid(v) && pickOk(v.pick, v.typed)}
      onSaved={(p) => onDone(p as ProductView)}
      onSave={(v) => {
        const small = smallUnit(v.unit);
        const dose = num(v.dose);
        const stages = stageMap(v);
        if (!product) {
          const body: ProductInput = {
            name: v.name.trim(),
            product_role: v.role,
            unit: v.unit,
            size: num(v.size)!,
            ...(small !== "pcs" && dose !== undefined ? { dose_per_l: dose } : {}),
            ...(small !== "pcs" && Object.keys(stages).length > 0 ? { dose_by_stage: stages } : {}),
            ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
            ...(v.pick === "type" ? { price_minor: typedMinor(v.typed)! } : {}),
          };
          return create.mutateAsync(body);
        }
        const body: ProductPatch = {
          ...(v.name.trim() !== initial.name ? { name: v.name.trim() } : {}),
          ...(v.role !== initial.role ? { product_role: v.role } : {}),
          ...(v.unit !== initial.unit ? { unit: v.unit } : {}),
          ...(num(v.size) !== num(initial.size) ? { size: num(v.size)! } : {}),
          // Pieces have no dose: switching to them clears what the hidden fields held.
          ...(small === "pcs"
            ? {
                ...(initial.dose !== "" ? { dose_per_l: null } : {}),
                ...(Object.keys(stageMap(initial)).length ? { dose_by_stage: {} } : {}),
              }
            : {
                ...(v.dose.trim() !== initial.dose.trim() ? { dose_per_l: dose ?? null } : {}),
                ...(JSON.stringify(stages) !== JSON.stringify(stageMap(initial)) ? { dose_by_stage: stages } : {}),
              }),
          ...(v.notes.trim() !== initial.notes.trim() ? { notes: v.notes.trim() } : {}),
          ...(aliasesChanged(initial.aliases, v.aliases) ? { aliases: v.aliases } : {}),
        };
        return patch.mutateAsync(body);
      }}
      render={(v, set) => {
        const small = smallUnit(v.unit);
        const free = SPECIES_STAGES.filter((s) => v.byStage[s] === undefined);
        return (
          <>
            <TextField label={S.form.name} required value={v.name} onChange={(name) => set({ ...v, name })} />
            <Chips
              label={S.form.role}
              value={v.role}
              options={PRODUCT_ROLES.map((r) => ({ value: r, label: S.role[r] }))}
              onChange={(role) => set({ ...v, role })}
            />
            <div className="gear-size-unit">
              <NumberField
                label={S.form.size}
                required
                decimal
                value={v.size}
                onChange={(size) => set({ ...v, size })}
              />
              <Chips
                label={S.form.unit}
                value={v.unit}
                options={PRODUCT_UNITS.map((u) => ({ value: u, label: S.units[u] }))}
                onChange={(unit) => set({ ...v, unit })}
              />
            </div>
            {small !== "pcs" && (
              <>
                <div className="gear-dose-row">
                  <NumberField
                    label={S.form.perLitre(small)}
                    decimal
                    value={v.dose}
                    onChange={(dose) => set({ ...v, dose })}
                  />
                  {!v.stagesOpen && (
                    <button
                      type="button"
                      className="link-button gear-stage-toggle"
                      onClick={() => set({ ...v, stagesOpen: true })}
                    >
                      {S.form.stageDose}
                    </button>
                  )}
                </div>
                {v.stagesOpen && (
                  <div className="field">
                    <span className="field-label">{S.form.stageDose}</span>
                    {SPECIES_STAGES.filter((s) => v.byStage[s] !== undefined).map((s) => (
                      <div key={s} className="gear-stage-row">
                        <NumberField
                          label={S.form.stageLabel(strings.stages[s] ?? s, small)}
                          decimal
                          value={v.byStage[s] ?? ""}
                          onChange={(x) => set({ ...v, byStage: { ...v.byStage, [s]: x } })}
                        />
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => {
                            const { [s]: _gone, ...rest } = v.byStage;
                            set({ ...v, byStage: rest });
                          }}
                        >
                          {S.form.removeStage}
                        </button>
                      </div>
                    ))}
                    {free.length > 0 && (
                      <SelectField
                        label={S.form.addStage}
                        value=""
                        onChange={(s) => s && set({ ...v, byStage: { ...v.byStage, [s]: "" } })}
                      >
                        <option value="" />
                        {free.map((s) => (
                          <option key={s} value={s}>
                            {strings.stages[s] ?? s}
                          </option>
                        ))}
                      </SelectField>
                    )}
                  </div>
                )}
              </>
            )}
            <TextArea label={S.form.notes} value={v.notes} onChange={(notes) => set({ ...v, notes })} />
            {product && (
              <OtherNames value={v.aliases} onChange={(aliases) => set({ ...v, aliases })} ownName={v.name} />
            )}
            {!product && (
              <div className="gear-new-price">
                <ItsPrice
                  lines={[]}
                  pick={v.pick}
                  typed={v.typed}
                  onPick={(pick) => set({ ...v, pick })}
                  onTyped={(typed) => set({ ...v, typed })}
                />
              </div>
            )}
          </>
        );
      }}
    />
  );
}
