import type { BatchView, PlacementTarget } from "@rhizel/shared";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useBatch, useGraduate, useVessel } from "../api/propagationQueries";
import { useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { TextField } from "../components/fields";
import { PageTitle, TopBar } from "../components/kit";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { SpotPicker } from "../components/SpotPicker";
import { Stepper } from "../components/Stepper";
import { useToast } from "../components/Toast";
import { strings } from "../strings";

/** Direct route fallback (/batches/:id/graduate): renders the same wizard as GraduateSheet. */
export function Graduate() {
  const { id = "" } = useParams();
  const batch = useBatch(id);
  const species = useSpeciesList();
  const navigate = useNavigate();
  const err = batch.error ?? species.error;
  if (!batch.data || !species.data)
    return err ? <p className="page muted">{loadErrorText(err)}</p> : <Skeleton kind="page" />;
  const b = batch.data;
  const common = species.data.find((s) => s.id === b.species_id)?.names.common ?? strings.plants.species;
  return (
    <section className="page page-narrow stack">
      <TopBar
        backTo={`/batches/${b.id}`}
        backLabel={[common, b.cultivar].filter(Boolean).join(" · ")}
        title={strings.graduate.title}
      />
      <PageTitle title={strings.graduate.title} />
      <div className="form-surface">
        <GraduateWizard b={b} common={common} onDone={() => navigate(`/batches/${b.id}`, { replace: true })} />
      </div>
    </section>
  );
}

/** Focused modal wizard for graduating seedlings directly over the Batch page (UI design §11.1). */
export function GraduateSheet({
  open,
  batch,
  common,
  onClose,
}: {
  open: boolean;
  batch: BatchView;
  common: string;
  onClose: () => void;
}) {
  if (!open) return null;
  const sub = [batch.cultivar || common, batch.cultivar ? common : null].filter(Boolean).join(" · ");
  return (
    <GraduateWizard
      b={batch}
      common={common}
      onDone={onClose}
      renderShell={(body, footer, step) => (
        <Sheet
          open
          size={step === 2 ? "wide" : "normal"}
          title={strings.graduate.title}
          sub={sub}
          onClose={onClose}
          footer={footer}
        >
          {body}
        </Sheet>
      )}
    />
  );
}

/** Three steps: how many + names, where each goes, the rest. */
function GraduateWizard({
  b,
  common,
  onDone,
  renderShell,
}: {
  b: BatchView;
  common: string;
  onDone: () => void;
  renderShell?: (
    body: import("react").ReactNode,
    footer: import("react").ReactNode,
    step: number,
  ) => import("react").ReactNode;
}) {
  const graduate = useSingleFlight(useGraduate(b.id));
  const toast = useToast();
  // Each seedling starts in the batch's own vessel; it has to be moved out to become a plant.
  const home: PlacementTarget = { type: "vessel", id: b.vessel_id };
  const tray = useVessel(b.vessel_id).data?.name ?? strings.graduate.batchVessel;
  const [step, setStep] = useState(1);
  const [count, setCount] = useState(Math.min(1, b.remaining));
  const [names, setNames] = useState<string[]>([]);
  const [targets, setTargets] = useState<(PlacementTarget | null)[]>([]);
  const [given, setGiven] = useState(0);
  const [composted, setComposted] = useState(0);
  const [done, setDone] = useState(false);
  const nameAt = (i: number) => names[i] ?? `${common} ${i + 1}`;
  const targetAt = (i: number) => (targets[i] === undefined ? home : targets[i]!);
  const total = count + given + composted;
  /** Grid spots picked for the other seedlings, so two can't take the same one (UI design §11.7). */
  const reservedFor = (i: number): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let j = 0; j < count; j++) {
      const t = targetAt(j);
      if (j !== i && t?.type === "site") out[t.id] = nameAt(j);
    }
    return out;
  };
  const over = total > b.remaining;
  const stays = (i: number) => {
    const t = targetAt(i);
    return t?.type === "vessel" && t.id === b.vessel_id;
  };
  const anyStays = Array.from({ length: count }, (_, i) => stays(i)).some(Boolean);

  const submit = () =>
    graduate.mutate(
      {
        plants: Array.from({ length: count }, (_, i) => ({ name: nameAt(i).trim(), target: targetAt(i) })),
        given_away: given,
        composted,
        done,
      },
      {
        onSuccess: () => {
          toast.show(strings.graduate.graduated(count));
          onDone();
        },
      },
    );

  const actions = (
    <div className="wizard-actions">
      {step > 1 && (
        <button type="button" className="button-soft" onClick={() => setStep(step - 1)}>
          {strings.graduate.back}
        </button>
      )}
      {step < 3 ? (
        <button
          type="button"
          className="button-main"
          disabled={names.slice(0, count).some((n) => n !== undefined && !n.trim()) || (step === 2 && anyStays)}
          onClick={() => setStep(step + 1)}
        >
          {strings.graduate.next}
        </button>
      ) : (
        <button
          type="button"
          className="button-main"
          disabled={over || total === 0 || anyStays || graduate.isPending}
          onClick={submit}
        >
          {strings.graduate.submit}
        </button>
      )}
    </div>
  );

  const body = (
    <div className="stack">
      <div className="wizard-steps">
        <h2 className="step-h">{strings.graduate.step(step)}</h2>
        <div className="wizard-dots" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span key={n} className={n === step ? "wizard-dot active" : n < step ? "wizard-dot done" : "wizard-dot"} />
          ))}
        </div>
      </div>
      {step === 1 && (
        <>
          <Stepper
            id="count"
            label={strings.graduate.howMany}
            value={count}
            onChange={setCount}
            step={1}
            min={0}
            max={Math.max(0, b.remaining)}
            hint={`${b.remaining} remaining`}
          />
          {count > 0 && (
            <div className={count > 1 ? "form-grid-2" : "stack-tight"}>
              {Array.from({ length: count }, (_, i) => (
                <TextField
                  key={i}
                  label={strings.graduate.nameOf(i + 1)}
                  required
                  value={nameAt(i)}
                  onChange={(v) => setNames((n) => Object.assign([...n], { [i]: v }))}
                />
              ))}
            </div>
          )}
        </>
      )}
      {step === 2 &&
        Array.from({ length: count }, (_, i) => (
          <div key={i} role="group" aria-label={strings.graduate.whereOf(nameAt(i))} className="kit-card picker-group">
            <SpotPicker
              label={strings.graduate.whereOf(nameAt(i))}
              value={targetAt(i)}
              reserved={reservedFor(i)}
              onChange={(t) => setTargets((ts) => Object.assign([...ts], { [i]: t }))}
            />
            {stays(i) && <p className="warning">{strings.graduate.stillInBatch(tray)}</p>}
          </div>
        ))}
      {step === 3 && (
        <>
          <div className="stepper-grid">
            <Stepper
              id="given"
              label={strings.graduate.givenAway}
              value={given}
              onChange={setGiven}
              step={1}
              min={0}
              max={1000}
            />
            <Stepper
              id="composted"
              label={strings.graduate.composted}
              value={composted}
              onChange={setComposted}
              step={1}
              min={0}
              max={1000}
            />
          </div>
          <label className="check check-card">
            <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
            <span>{strings.graduate.done}</span>
          </label>
        </>
      )}
      {over && <p className="warning">{strings.graduate.onlyLeft(b.remaining)}</p>}
      {graduate.error && (
        <p className="form-error" role="alert">
          {errorText(graduate.error)}
        </p>
      )}
      {!renderShell && actions}
    </div>
  );

  return renderShell ? renderShell(body, actions, step) : body;
}
