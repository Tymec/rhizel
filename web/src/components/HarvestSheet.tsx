import type { HarvestInput } from "@rhizel/shared";
import { useRef, useState } from "react";
import { type Harvest, useAddHarvest, usePatchHarvest, useUndoEntry } from "../api/plantQueries";
import { formatMoney, moneyInput, parseMoney, useCurrency } from "../money";
import { strings } from "../strings";
import { TextField } from "./fields";
import { errorText } from "./SaveForm";
import { Sheet } from "./Sheet";
import { Stepper } from "./Stepper";
import { useToast } from "./Toast";

type Props = { open: boolean; plantId: string; plantName: string; onClose: () => void; edit?: Harvest };

/** Total weight + count, or each fruit weighed one by one (UI design §6.3). */
export function HarvestSheet({ open, plantId, plantName, onClose, edit }: Props) {
  if (!open) return null;
  return <HarvestDialog plantId={plantId} plantName={plantName} onDone={onClose} edit={edit} />;
}

function HarvestDialog({
  plantId,
  plantName,
  onDone,
  edit,
}: {
  plantId: string;
  plantName: string;
  onDone: () => void;
  edit?: Harvest;
}) {
  const add = useAddHarvest(plantId);
  const patch = usePatchHarvest(plantId, edit?.id ?? "");
  const toast = useToast();
  const undo = useUndoEntry(plantId);
  const [each, setEach] = useState(Boolean(edit?.fruits_g?.length));
  const [grams, setGrams] = useState(edit?.weight_g ?? 25);
  const [count, setCount] = useState(edit?.count ?? 1);
  const [one, setOne] = useState(20);
  const [fruits, setFruits] = useState<number[]>(edit?.fruits_g ?? []);
  const [error, setError] = useState<string | null>(null);
  // What the harvest was worth: the shown figure, and the grower's own one after "Change".
  const shownValue = edit?.override_minor ?? edit?.value_minor ?? null;
  const startText = shownValue === null ? "" : moneyInput(shownValue);
  const [changing, setChanging] = useState(false);
  const [valueText, setValueText] = useState(startText);
  const typedValue = valueText.trim() === "" ? null : parseMoney(valueText);
  const valueBad = changing && valueText.trim() !== "" && typedValue === null;
  const saving = add.isPending || patch.isPending;
  // A second tap can land before React re-renders with isPending; the ref closes that gap.
  const inFlight = useRef(false);
  const total = fruits.reduce((a, b) => a + b, 0);

  const save = async () => {
    if (saving || inFlight.current) return;
    inFlight.current = true;
    const body: HarvestInput = each ? { fruits_g: fruits } : { weight_g: grams, ...(count > 0 ? { count } : {}) };
    // Empty clears the grower's figure (back to the average price); an untouched box sends nothing.
    if (edit && changing && valueText !== startText) {
      if (typedValue === null) body.value_minor = null;
      else if (typedValue !== edit.override_minor) body.value_minor = typedValue;
    }
    setError(null);
    try {
      if (edit) {
        await patch.mutateAsync(body);
        onDone();
        return;
      }
      const res = await add.mutateAsync(body);
      onDone();
      const text =
        res.record && each
          ? strings.harvest.newRecord(Math.max(...fruits))
          : strings.plant.toasts.harvest(each ? total : grams);
      toast.show(text, () => undo({ kind: "harvest", entryId: res.id }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      inFlight.current = false;
    }
  };

  const footer = (
    <div className="sheet-foot-split">
      <button type="button" className="link-button" onClick={() => setEach(!each)}>
        {each ? strings.harvest.weighTotal : strings.harvest.weighEach}
      </button>
      <button
        type="button"
        className="button-main"
        disabled={saving || valueBad || (each ? fruits.length === 0 : grams <= 0)}
        onClick={save}
      >
        {each ? strings.harvest.saveFruits(fruits.length, total) : strings.harvest.save}
      </button>
    </div>
  );

  return (
    <Sheet open title={strings.harvest.title} sub={plantName} onClose={onDone} footer={footer}>
      {each ? (
        <>
          <Stepper
            id="fruit"
            label={strings.harvest.thisFruit}
            value={one}
            onChange={setOne}
            step={1}
            min={1}
            max={20000}
            unit="g"
            quick={[-10, 10, 50]}
          />
          <button type="button" className="button-soft" onClick={() => setFruits((f) => [...f, one])}>
            {strings.harvest.addFruit}
          </button>
          <div>
            <div className="field-label">{strings.harvest.weighed}</div>
            <div className="fruit-chips">
              {fruits.length === 0 && <span className="muted small">{strings.harvest.noneYet}</span>}
              {fruits.map((g, i) => (
                <button
                  key={i}
                  type="button"
                  className="chip-button tabular"
                  aria-label={strings.harvest.removeFruit(g)}
                  onClick={() => setFruits((f) => f.filter((_, j) => j !== i))}
                >
                  {g} g
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="stepper-grid">
          <Stepper
            id="grams"
            label={strings.harvest.weight}
            value={grams}
            onChange={setGrams}
            step={5}
            min={0}
            max={100000}
            unit="g"
            quick={[10, 25, 50, 100]}
          />
          <Stepper
            id="count"
            label={strings.harvest.fruits}
            value={count}
            onChange={setCount}
            step={1}
            min={0}
            max={500}
          />
        </div>
      )}
      {edit && (
        <HarvestValue
          edit={edit}
          changing={changing}
          text={valueText}
          bad={valueBad}
          onChange={() => setChanging(true)}
          onText={setValueText}
        />
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}

/** "Value 2,00 zł · Change": the figure from the average price (or the grower's), and a box to set their own. */
function HarvestValue({
  edit,
  changing,
  text,
  bad,
  onChange,
  onText,
}: {
  edit: Harvest;
  changing: boolean;
  text: string;
  bad: boolean;
  onChange: () => void;
  onText: (v: string) => void;
}) {
  const H = strings.costs.harvests;
  const currency = useCurrency();
  if (changing)
    return (
      <TextField
        label={H.value}
        inputMode="decimal"
        autoFocus
        value={text}
        invalid={bad}
        hint={bad ? strings.costs.price.bad : H.emptyUsesAverage}
        onChange={onText}
      />
    );
  return (
    <p className="harvest-value" data-testid="harvest-value">
      <span className="muted">{H.value}</span>{" "}
      <b className="tabular">{edit.value_minor === null ? H.noValue : formatMoney(edit.value_minor, currency)}</b>
      {edit.value_from === "override" && <span className="muted small"> · {H.ownFigure}</span>}{" "}
      <button type="button" className="link-button" onClick={onChange}>
        {H.change}
      </button>
    </p>
  );
}
