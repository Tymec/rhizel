import { type CareData, type CareKind, smallUnit } from "@rhizel/shared";
import { useState } from "react";
import { type Scope, useCareLog, useLatestReadings, useSystemTargets } from "../../api/careQueries";
import { useProducts } from "../../api/gearQueries";
import { useSystem } from "../../api/queries";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { lastTyped, rolesForKind, UsageSection, type UseRow, useUsePrefill, useUseRows } from "../gear/UsageSection";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Stepper } from "../Stepper";
import { kindLabel } from "./careWords";
import { PhProductSelect } from "./PhProductSelect";

export type CareValues = {
  data?: CareData;
  reading?: { ph?: number; ec?: number; water_c?: number };
  /** What was used; sent with the log, so a log queued offline carries them. */
  uses?: UseRow[];
};
type Props = {
  open: boolean;
  scope: Scope;
  kind: CareKind;
  /** Where it is, for the sub line ("DWC tote A"). */
  place: string;
  text?: string | null;
  /** Starting values, e.g. the task's "about 3.5 L". */
  prefill?: { litres?: number };
  onClose: () => void;
  /** Saves; the sheet closes on success and keeps the values on failure. */
  onSubmit: (v: CareValues) => Promise<unknown>;
};

/** Logging sheet for kinds with values (UI design §5): big steppers, pre-filled, one primary button. */
export function CareSheet({ open, scope, kind, place, text, prefill, onClose, onSubmit }: Props) {
  if (!open) return null;
  return (
    <CareDialog
      scope={scope}
      kind={kind}
      place={place}
      label={kindLabel(kind, text)}
      prefill={prefill}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

const PRODUCT_KEY = "rz-last-product";
const lastProduct = () => {
  try {
    return localStorage.getItem(PRODUCT_KEY) ?? "";
  } catch {
    return "";
  }
};

type Metric = "ph" | "ec" | "water_c";
const METRIC: Record<
  Metric,
  { step: number; min: number; max: number; fallback: number; decimals: 0 | 1; unit?: string }
> = {
  ph: { step: 0.1, min: 3, max: 9, fallback: 6.0, decimals: 1 },
  ec: { step: 0.1, min: 0, max: 5, fallback: 1.5, decimals: 1, unit: "mS/cm" },
  water_c: { step: 0.5, min: 5, max: 35, fallback: 20, decimals: 1, unit: "°C" },
};

function CareDialog({
  scope,
  kind,
  place,
  label,
  prefill,
  onClose,
  onSubmit,
}: {
  scope: Scope;
  kind: CareKind;
  place: string;
  label: string;
  prefill?: Props["prefill"];
  onClose: () => void;
  onSubmit: Props["onSubmit"];
}) {
  const latest = useLatestReadings(
    scope,
    kind === "reading" || kind === "reservoir_change" || kind === "ph_adjust" || kind === "ec_adjust",
  );
  const lastTopUp = useCareLog(scope, "top_up", kind === "top_up");
  const prevLitres = Number(lastTopUp.data?.[0]?.data.litres) || undefined;
  // A nutrient change refills the whole reservoir.
  const sys = useSystem(scope.id, kind === "reservoir_change" && scope.type === "system");
  const reservoirL = sys.data?.reservoir?.volume_l ?? sys.data?.container?.volume_l ?? undefined;
  const targets = useSystemTargets(
    scope.type === "system" && (kind === "reading" || kind === "reservoir_change") ? scope.id : "",
  );
  const targetHint = (m: Metric) => {
    const r = targets.data?.[m];
    if (!r) return undefined;
    const unit = METRIC[m].unit ? ` ${METRIC[m].unit}` : "";
    return `Target ${r[0]}–${r[1]}${unit}`;
  };

  const [litres, setLitres] = useState<number | null>(null);
  const [values, setValues] = useState<Partial<Record<Metric, number>>>({});
  const [on, setOn] = useState<Record<Metric, boolean>>({
    ph: kind === "reading",
    ec: kind === "reading",
    water_c: false,
  });
  const [product, setProduct] = useState(lastProduct);
  // Typed in the box here: keep the box if the shelf arrives later, so nothing the grower wrote is dropped.
  const [typedHere, setTypedHere] = useState(false);
  const [ml, setMl] = useState<number | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const metricValue = (m: Metric) => values[m] ?? latest.data?.[m]?.value ?? METRIC[m].fallback;
  const litresValue = litres ?? prefill?.litres ?? (kind === "top_up" ? (prevLitres ?? 1) : (reservoirL ?? 10));
  const adjustMetric: Metric = kind === "ec_adjust" ? "ec" : "ph";

  // What you used: a section on nutrient kinds. On pH and EC adjust it takes the product box's place, but only
  // when the shelf has a product for it; otherwise the box stays as it always was.
  const roles = rolesForKind(kind);
  const nutrient = kind === "top_up" || kind === "reservoir_change";
  const shelf = useProducts({ include_archived: true });
  const onShelf = (shelf.data ?? []).filter((p) => p.archived_at === null);
  const hasRole = onShelf.some((p) => roles.includes(p.product_role));
  const keepText = typedHere && product.trim() !== "";
  const phPicker = kind === "ph_adjust" && hasRole && !keepText;
  const ecFromShelf = kind === "ec_adjust" && hasRole && !keepText;
  const withUses = nutrient || ecFromShelf;
  const usage = useUsePrefill({
    scope,
    kind: nutrient ? kind : undefined,
    roles,
    litres: nutrient ? litresValue : undefined,
    enabled: nutrient || kind === "ph_adjust" || kind === "ec_adjust",
  });
  const [uses, setOwnUses] = useUseRows(usage.prefill?.rows ?? []);
  const lastPh = lastTyped(usage.recent, onShelf, roles);
  const [picked, setPicked] = useState<string | null>(null);
  // Last time's pH product on this scope, else None: nothing is used unless the grower picks it.
  const phProduct = picked ?? lastPh?.product_id ?? "";
  const phUnit = smallUnit(onShelf.find((p) => p.id === phProduct)?.unit ?? "ml");
  const mlValue = ml ?? (phPicker && lastPh && lastPh.product_id === phProduct ? lastPh.amount : 1);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const reading = Object.fromEntries(
      (Object.keys(on) as Metric[]).filter((m) => on[m]).map((m) => [m, metricValue(m)]),
    );
    let v: CareValues;
    if (kind === "reading") v = { reading };
    else if (kind === "top_up") v = { data: { litres: litresValue } };
    else if (kind === "reservoir_change")
      v = {
        data: {
          litres: litresValue,
          ...(on.ph && { ph_after: metricValue("ph") }),
          ...(on.ec && { ec_after: metricValue("ec") }),
        },
      };
    else {
      const [b, a] =
        adjustMetric === "ph" ? (["ph_before", "ph_after"] as const) : (["ec_before", "ec_after"] as const);
      // From the shelf, the product is a use; typed, it stays the entry's text as before.
      const typed = !phPicker && !ecFromShelf && product.trim();
      // A shelf product's amount is its use row; `ml` only says it again when that amount is in ml. EC from the
      // shelf has no ml of its own: its rows carry the amounts.
      const usedFromShelf = phPicker && phProduct !== "";
      v = {
        data: {
          ...(typed && { product: typed }),
          ...(!(usedFromShelf && phUnit !== "ml") && !ecFromShelf && { ml: mlValue }),
          [b]: before ?? metricValue(adjustMetric),
          ...(after !== null && { [a]: after }),
        },
        ...(phPicker && phProduct && { uses: [{ product_id: phProduct, amount: mlValue }] }),
      };
      try {
        if (typed) localStorage.setItem(PRODUCT_KEY, typed);
      } catch {
        // per-device convenience only
      }
    }
    if (withUses && uses.length) v = { ...v, uses };
    try {
      await onSubmit(v);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const metricToggle = (m: Metric) => (
    <button
      key={m}
      type="button"
      className="chip-button"
      aria-pressed={on[m]}
      onClick={() => setOn({ ...on, [m]: !on[m] })}
    >
      {strings.care[m]}
    </button>
  );
  const metricStepper = (m: Metric, label = strings.care[m]) =>
    on[m] && (
      <Stepper
        key={m}
        id={m}
        label={label}
        value={metricValue(m)}
        onChange={(x) => setValues({ ...values, [m]: x })}
        step={METRIC[m].step}
        min={METRIC[m].min}
        max={METRIC[m].max}
        decimals={METRIC[m].decimals}
        unit={METRIC[m].unit}
        hint={targetHint(m)}
      />
    );
  const activeReadingMetrics = (
    kind === "reading" ? (["ph", "ec", "water_c"] as const) : (["ph", "ec"] as const)
  ).filter((m) => on[m]);

  return (
    <Sheet
      open
      title={label}
      sub={place}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-main"
          disabled={saving || (kind === "reading" && !on.ph && !on.ec && !on.water_c)}
          onClick={save}
        >
          {strings.care.save(label)}
        </button>
      }
    >
      {(kind === "top_up" || kind === "reservoir_change") && (
        <Stepper
          id="litres"
          label={strings.care.litres}
          value={litresValue}
          onChange={setLitres}
          step={0.5}
          min={0.5}
          max={500}
          decimals={1}
          unit="L"
          quick={[0.5, 1, 2, 5]}
        />
      )}
      {(kind === "reading" || kind === "reservoir_change") && (
        <>
          <div className="chips" role="group" aria-label={strings.care.alsoMeasured}>
            {(kind === "reading" ? (["ph", "ec", "water_c"] as const) : (["ph", "ec"] as const)).map(metricToggle)}
          </div>
          {activeReadingMetrics.length > 0 && (
            <div className={activeReadingMetrics.length > 1 ? "stepper-grid" : undefined}>
              {activeReadingMetrics.map((m) => metricStepper(m))}
            </div>
          )}
        </>
      )}
      {(kind === "ph_adjust" || kind === "ec_adjust") && (
        <>
          {phPicker ? (
            <PhProductSelect products={onShelf} roles={roles} value={phProduct} onChange={setPicked} />
          ) : ecFromShelf ? (
            <UsageSection
              roles={roles}
              value={uses}
              onChange={setOwnUses}
              prefill={usage.prefill}
              recent={usage.recent}
            />
          ) : (
            <TextField
              label={strings.care.product}
              value={product}
              onChange={(v) => {
                setProduct(v);
                setTypedHere(true);
              }}
            />
          )}
          {!ecFromShelf && (
            <Stepper
              id="ml"
              label={strings.care.ml}
              value={mlValue}
              onChange={setMl}
              step={0.1}
              min={0.1}
              max={500}
              decimals={1}
              unit={phPicker ? phUnit : "ml"}
              quick={[0.5, 1, 5]}
            />
          )}
          <div className="stepper-grid">
            <Stepper
              id="before"
              label={adjustMetric === "ph" ? strings.care.phBefore : strings.care.ecBefore}
              value={before ?? metricValue(adjustMetric)}
              onChange={setBefore}
              step={0.1}
              min={METRIC[adjustMetric].min}
              max={METRIC[adjustMetric].max}
              decimals={1}
            />
            <Stepper
              id="after"
              label={adjustMetric === "ph" ? strings.care.phAfter : strings.care.ecAfter}
              value={after ?? metricValue(adjustMetric)}
              onChange={setAfter}
              step={0.1}
              min={METRIC[adjustMetric].min}
              max={METRIC[adjustMetric].max}
              decimals={1}
            />
          </div>
        </>
      )}
      {nutrient && (
        <UsageSection roles={roles} value={uses} onChange={setOwnUses} prefill={usage.prefill} recent={usage.recent} />
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
