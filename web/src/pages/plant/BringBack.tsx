import type { PlantView } from "@rhizel/shared";
import { useState } from "react";
import { useBringBack, useBringBackOptions } from "../../api/plantQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { loadErrorText } from "../../components/SaveForm";
import { SheetFooter } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { Failed } from "./forms";

type Choice = "old" | "none" | "else";

/** Where an ended plant goes when it comes back. `onDone(true)`: the grower wants to pick the place next. */
export function BringBackForm({ p, onDone }: { p: PlantView; onDone: (pickPlace: boolean) => void }) {
  const S = strings.plant.bringBack;
  const options = useBringBackOptions(p.id);
  const bringBack = useSingleFlight(useBringBack(p.id));
  const toast = useToast();
  const online = useOnline();
  const wide = useWide();
  const [choice, setChoice] = useState<Choice>("none");

  if (!options.data)
    return <p className="muted small">{options.error ? loadErrorText(options.error) : strings.loading}</p>;
  const old = options.data.old_place;
  const usable = !!old && !old.gone && !old.taken_by;
  const option = (value: Choice, title: string, sub: string, disabled = false) => (
    <label className="kit-row move-option">
      <input
        type="radio"
        name="bring-back-to"
        value={value}
        checked={choice === value}
        disabled={disabled}
        onChange={() => setChoice(value)}
      />
      <span className="kit-row-main">
        <span className={disabled ? "kit-row-title muted" : "kit-row-title"}>{title}</span>
        <span className="kit-row-sub">{sub}</span>
      </span>
    </label>
  );
  const save = () =>
    bringBack.mutate(choice === "old" && usable ? { target: old.target } : {}, {
      onSuccess: () => {
        toast.show(S.done);
        onDone(choice === "else");
      },
      // Someone else may have taken the place meanwhile: show it as it is now.
      onError: () => {
        setChoice("none");
        void options.refetch();
      },
    });

  return (
    <div className="stack-tight">
      <p className="muted small">{S.hint(p.name)}</p>
      <p aria-hidden="true">{S.where}</p>
      <fieldset className="kit-card move-group">
        <legend className="visually-hidden">{S.where}</legend>
        {old &&
          option(
            "old",
            old.label,
            old.gone ? S.oldGone : old.taken_by ? S.oldTaken(old.taken_by) : old.revives ? S.oldRevives : S.old,
            !usable,
          )}
        {option("none", S.unplaced, S.unplacedSub)}
        {option("else", S.elsewhere, S.elsewhereSub)}
      </fieldset>
      <Failed error={bringBack.error} />
      <SheetFooter>
        {wide && (
          <button type="button" className="button-outline" onClick={() => onDone(false)}>
            {strings.actions.cancel}
          </button>
        )}
        <button type="button" className="button-main" disabled={bringBack.isPending || !online} onClick={save}>
          {S.action}
        </button>
        {!online && <p className="muted small">{strings.offline.needsConnection}</p>}
      </SheetFooter>
    </div>
  );
}
