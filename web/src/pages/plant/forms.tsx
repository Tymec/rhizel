import {
  DRY_DEFAULT_PCT,
  END_STATUSES,
  type EndStatus,
  effectiveProfile,
  HEALTH_KINDS,
  HEALTH_SEVERITIES,
  type HealthIssueView,
  type HealthKind,
  type HealthSeverity,
  type PlantView,
  type Profile,
  READING_METRICS,
  ROLES_FOR,
  type SpeciesStage,
  todayIn,
} from "@rhizel/shared";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useUndoCare } from "../../api/careQueries";
import {
  type NoteOwner,
  useAddHealthIssue,
  useAddJournal,
  useAddTreatment,
  useArchiveVessel,
  useEndPlant,
  usePatchIssue,
  usePatchPlant,
  useSetStage,
  useUndoEnd,
  useUndoEntry,
  useUngraduate,
} from "../../api/plantQueries";
import { type SpeciesView, useSpeciesList } from "../../api/queries";
import { useSingleFlight } from "../../api/singleFlight";
import { useToday } from "../../components/care/careWords";
import { PriceBox, useEditPrice } from "../../components/costs/PriceField";
import { DateField } from "../../components/DateField";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../../components/fields";
import { UsageSection, type UseRow, useUsePrefill } from "../../components/gear/UsageSection";
import { Segmented } from "../../components/kit";
import { MiniStepper } from "../../components/MiniStepper";
import { OtherNames } from "../../components/OtherNames";
import { Button } from "../../components/parts/Button";
import { errorText, SaveForm } from "../../components/SaveForm";
import { SheetFooter } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { aliasesChanged } from "../../lib/aliases";
import { strings } from "../../strings";

import { ParentPicker } from "./modifiers";

export function TargetsForm({
  p,
  species,
  soil = false,
  onDone,
}: {
  p: PlantView;
  species: SpeciesView;
  /** A soil pot has no water chemistry to set: only its dry level, when a moisture probe reports it. */
  soil?: boolean;
  onDone: () => void;
}) {
  const patch = useSingleFlight(usePatchPlant(p.id));
  const toast = useToast();
  const stage = p.stage.stage;
  const current = effectiveProfile(species, stage, p.care_overrides);
  const [d, setD] = useState(
    () =>
      Object.fromEntries(READING_METRICS.map((m) => [m, [str(current[m]?.[0]), str(current[m]?.[1])]])) as Record<
        (typeof READING_METRICS)[number],
        [string, string]
      >,
  );
  // The stage's own dry level; null leaves it to the species (or the default).
  const [dry, setDry] = useState<number | null>(p.care_overrides[stage]?.dry_pct ?? null);
  const save = () => {
    const prof: Profile = { ...(p.care_overrides[stage] ?? {}) };
    if (p.dry_level) {
      if (dry === null) delete prof.dry_pct;
      else prof.dry_pct = dry;
    }
    for (const m of soil ? [] : READING_METRICS) {
      const [lo, hi] = d[m];
      const a = num(lo),
        b = num(hi);
      if (a !== undefined && b !== undefined && Number.isFinite(a) && Number.isFinite(b)) prof[m] = [a, b];
      else delete prof[m];
    }
    patch.mutate(
      { care_overrides: { ...p.care_overrides, [stage]: prof } },
      {
        onSuccess: () => {
          onDone();
          toast.show(strings.plant.toasts.targets);
        },
      },
    );
  };
  return (
    <>
      {p.dry_level && (
        <div className="field">
          <div className="node-setting-row">
            <span className="field-label">
              {strings.plant.dry.label}
              {dry !== null && (
                <button type="button" className="link-button dry-reset" onClick={() => setDry(null)}>
                  {strings.plant.dry.reset}
                </button>
              )}
            </span>
            <MiniStepper
              label={strings.plant.dry.label}
              value={dry ?? p.dry_level.species_pct ?? DRY_DEFAULT_PCT}
              min={0}
              max={100}
              step={5}
              format={(v) => `${v} %`}
              onChange={setDry}
            />
          </div>
          <span className="muted small">
            {p.dry_level.species_pct !== null
              ? strings.plant.dry.speciesHint(p.dry_level.species_pct)
              : strings.plant.dry.defaultHint(DRY_DEFAULT_PCT)}
          </span>
        </div>
      )}
      {(soil ? [] : READING_METRICS).map((m) => (
        <div key={m} className="row-2">
          <NumberField
            decimal
            label={`${strings.species.metrics[m]} ${strings.plant.min}`}
            value={d[m][0]}
            onChange={(v) => setD({ ...d, [m]: [v, d[m][1]] })}
          />
          <NumberField
            decimal
            label={`${strings.species.metrics[m]} ${strings.plant.max}`}
            value={d[m][1]}
            onChange={(v) => setD({ ...d, [m]: [d[m][0], v] })}
          />
        </div>
      ))}
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      <SheetFooter>
        <button type="button" className="button-main" disabled={patch.isPending} onClick={save}>
          {strings.plant.overridesSave}
        </button>
      </SheetFooter>
    </>
  );
}

export function Failed({ error }: { error: unknown }) {
  return error ? (
    <p className="form-error" role="alert">
      {errorText(error)}
    </p>
  ) : null;
}

export function NoteForm({ owner, onDone }: { owner: NoteOwner; onDone: () => void }) {
  const add = useSingleFlight(useAddJournal(owner));
  const toast = useToast();
  const undo = useUndoEntry(owner);
  const undoQueued = useUndoCare();
  const [text, setText] = useState("");
  return (
    <>
      <TextArea label={strings.plant.noteTitle} required rows={5} value={text} onChange={setText} />
      <Failed error={add.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-main"
          disabled={!text.trim() || add.isPending}
          onClick={() =>
            add.mutate(
              { text: text.trim() },
              {
                onSuccess: (r) => {
                  onDone();
                  // A note still in the offline queue is taken back out of it; a saved one is deleted.
                  toast.show(strings.plant.toasts.note, () =>
                    r.queued_id ? undoQueued({ queued_id: r.queued_id }) : undo({ kind: "journal", entryId: r.id }),
                  );
                },
              },
            )
          }
        >
          {strings.plant.noteSave}
        </button>
      </SheetFooter>
    </>
  );
}

export function HealthForm({ plantId, onDone }: { plantId: string; onDone: () => void }) {
  const add = useSingleFlight(useAddHealthIssue(plantId));
  const toast = useToast();
  const [kind, setKind] = useState<string>("pest");
  const [name, setName] = useState("");
  const [severity, setSeverity] = useState<string>("low");
  return (
    <>
      <SelectField label={strings.plant.healthKind} value={kind} onChange={setKind}>
        {HEALTH_KINDS.map((k) => (
          <option key={k} value={k}>
            {strings.healthKinds[k]}
          </option>
        ))}
      </SelectField>
      <TextField label={strings.plant.healthName} required value={name} onChange={setName} />
      <div className="field">
        <span className="field-label">{strings.plant.healthSeverity}</span>
        <Segmented
          label={strings.plant.healthSeverity}
          value={severity}
          onChange={setSeverity}
          options={HEALTH_SEVERITIES.map((s) => ({ value: s, label: strings.severities[s] }))}
        />
      </div>
      <Failed error={add.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-main"
          disabled={!name.trim() || add.isPending}
          onClick={() =>
            add.mutate(
              { kind, name: name.trim(), severity },
              {
                onSuccess: () => {
                  onDone();
                  toast.show(strings.plant.toasts.health);
                },
              },
            )
          }
        >
          {strings.plant.healthSave}
        </button>
      </SheetFooter>
    </>
  );
}

/** Correct an issue: kind, name, severity, the day it started, a note. */
export function IssueEditForm({
  plantId,
  issue,
  onDone,
}: {
  plantId: string;
  issue: HealthIssueView;
  onDone: () => void;
}) {
  const patch = usePatchIssue(plantId);
  const toast = useToast();
  const today = useToday();
  const startDay = todayIn(undefined, new Date(issue.started_at));
  return (
    <SaveForm
      initial={{
        kind: issue.kind,
        name: issue.name,
        severity: issue.severity,
        started: startDay,
        note: issue.note ?? "",
      }}
      canSubmit={(d) => !!d.name.trim()}
      onSave={(d) =>
        patch.mutateAsync({
          issueId: issue.id,
          ...(d.kind !== issue.kind && { kind: d.kind as HealthKind }),
          ...(d.name.trim() !== issue.name && { name: d.name.trim() }),
          ...(d.severity !== issue.severity && { severity: d.severity as HealthSeverity }),
          ...(d.started !== startDay && { started_at: new Date(`${d.started}T12:00:00`).toISOString() }),
          ...(d.note.trim() !== (issue.note ?? "") && { note: d.note.trim() || null }),
        })
      }
      onSaved={() => {
        toast.show(strings.issueEdit.saved);
        onDone();
      }}
      render={(d, set) => (
        <>
          <SelectField label={strings.plant.healthKind} value={d.kind} onChange={(kind) => set({ ...d, kind })}>
            {HEALTH_KINDS.map((k) => (
              <option key={k} value={k}>
                {strings.healthKinds[k]}
              </option>
            ))}
          </SelectField>
          <TextField
            label={strings.plant.healthName}
            required
            value={d.name}
            onChange={(name) => set({ ...d, name })}
          />
          <div className="field">
            <span className="field-label">{strings.plant.healthSeverity}</span>
            <Segmented
              label={strings.plant.healthSeverity}
              value={d.severity}
              onChange={(severity) => set({ ...d, severity })}
              options={HEALTH_SEVERITIES.map((s) => ({ value: s, label: strings.severities[s] }))}
            />
          </div>
          <DateField
            label={strings.issueEdit.started}
            value={d.started}
            today={today}
            onChange={(started) => set({ ...d, started })}
          />
          <TextArea label={strings.issueEdit.note} value={d.note} onChange={(note) => set({ ...d, note })} />
        </>
      )}
    />
  );
}

export function TreatmentForm({ plantId, issueId, onDone }: { plantId: string; issueId: string; onDone: () => void }) {
  const add = useSingleFlight(useAddTreatment(plantId));
  const toast = useToast();
  const [what, setWhat] = useState("");
  const usage = useUsePrefill({ scope: { type: "plant", id: plantId }, roles: ROLES_FOR.treat });
  const [own, setOwn] = useState<UseRow[] | null>(null);
  const uses = own ?? usage.prefill?.rows ?? [];
  return (
    <>
      <TextField label={strings.plant.treatmentWhat} required value={what} onChange={setWhat} />
      <UsageSection
        roles={ROLES_FOR.treat}
        value={uses}
        onChange={setOwn}
        prefill={usage.prefill}
        recent={usage.recent}
      />
      <Failed error={add.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-main"
          disabled={!what.trim() || add.isPending}
          onClick={() =>
            add.mutate(
              { issueId, what: what.trim(), ...(uses.length ? { uses } : {}) },
              {
                onSuccess: () => {
                  onDone();
                  toast.show(strings.plant.toasts.treatment);
                },
              },
            )
          }
        >
          {strings.plant.treatmentSave}
        </button>
      </SheetFooter>
    </>
  );
}

export function StageForm({ p, stages, onDone }: { p: PlantView; stages: SpeciesStage[]; onDone: () => void }) {
  const set = useSingleFlight(useSetStage(p.id));
  const toast = useToast();
  const [stage, setStage] = useState<SpeciesStage>(p.stage.stage);
  return (
    <>
      <SelectField label={strings.plants.stage} value={stage} onChange={(v) => setStage(v as SpeciesStage)}>
        {stages.map((s) => (
          <option key={s} value={s}>
            {strings.stages[s] ?? s}
          </option>
        ))}
      </SelectField>
      {stage === "dormant" && <p className="muted small">{strings.settling.dormantNote}</p>}
      <Failed error={set.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-main"
          disabled={stage === p.stage.stage || set.isPending}
          onClick={() =>
            set.mutate(
              { stage },
              {
                onSuccess: () => {
                  onDone();
                  toast.show(strings.plant.toasts.stage);
                },
              },
            )
          }
        >
          {strings.plant.stageSave}
        </button>
      </SheetFooter>
    </>
  );
}

/** Name, species and cultivar. Only species that have the plant's current stage are offered. */
export function DetailsForm({ p, onDone }: { p: PlantView; onDone: () => void }) {
  const patch = usePatchPlant(p.id);
  const today = useToday();
  const list = useSpeciesList();
  const toast = useToast();
  const species = (list.data ?? []).filter((s) => s.id === p.species.id || s.stages.includes(p.stage.stage));
  // Only a bought plant has a price.
  const bought = p.origin === "bought";
  const price = useEditPrice({ type: "plant", id: bought ? p.id : "" });
  return (
    <SaveForm
      initial={{
        name: p.name,
        speciesId: p.species.id,
        cultivar: p.cultivar ?? "",
        parentId: p.parent?.id ?? "",
        acquired: p.acquired_at,
        aliases: p.aliases,
      }}
      canSubmit={(d) => !!d.name.trim() && price.ok}
      onSave={async (d) => {
        const saved = await patch.mutateAsync({
          ...(d.name.trim() !== p.name && { name: d.name.trim() }),
          ...(d.speciesId !== p.species.id && { species_id: d.speciesId }),
          ...(d.cultivar.trim() !== (p.cultivar ?? "") && { cultivar: d.cultivar.trim() || null }),
          ...(d.parentId !== (p.parent?.id ?? "") && { parent_plant_id: d.parentId || null }),
          ...(d.acquired !== p.acquired_at && { acquired_at: d.acquired }),
          ...(aliasesChanged(p.aliases, d.aliases) && { aliases: d.aliases }),
        });
        if (bought) await price.save();
        return saved;
      }}
      onSaved={() => {
        toast.show(strings.plant.toasts.details);
        onDone();
      }}
      render={(d, set) => (
        <>
          <TextField label={strings.plants.name} required value={d.name} onChange={(name) => set({ ...d, name })} />
          <SelectField
            label={strings.plants.species}
            required
            value={d.speciesId}
            onChange={(speciesId) => set({ ...d, speciesId })}
          >
            {(species.length
              ? species
              : [{ id: p.species.id, names: { common: p.species.common, latin: p.species.latin } }]
            ).map((s) => (
              <option key={s.id} value={s.id}>
                {s.names.latin ? `${s.names.common} (${s.names.latin})` : s.names.common}
              </option>
            ))}
          </SelectField>
          <TextField
            label={strings.plants.cultivar}
            value={d.cultivar}
            onChange={(cultivar) => set({ ...d, cultivar })}
          />
          <DateField
            label={strings.plants.acquired}
            value={d.acquired}
            today={today}
            onChange={(acquired) => set({ ...d, acquired })}
          />
          <ParentPicker value={d.parentId} exclude={p.id} onChange={(parentId) => set({ ...d, parentId })} />
          {bought && <PriceBox value={price.text} onChange={price.setText} disabled={!price.ready} />}
          <OtherNames value={d.aliases} onChange={(aliases) => set({ ...d, aliases })} ownName={d.name} />
        </>
      )}
    />
  );
}

export function EndForm({
  plantId,
  onDone,
}: {
  plantId: string;
  onDone: (emptied: { id: string; name: string } | null) => void;
}) {
  const end = useSingleFlight(useEndPlant(plantId));
  const toast = useToast();
  const undoEnd = useUndoEnd(plantId);
  const [status, setStatus] = useState<EndStatus>("dead");
  const [reason, setReason] = useState("");
  return (
    <>
      <p className="muted small">{strings.plant.endHint}</p>
      <SelectField label={strings.plant.endStatus} value={status} onChange={(v) => setStatus(v as EndStatus)}>
        {END_STATUSES.map((s) => (
          <option key={s} value={s}>
            {strings.plants.endStatus[s]}
          </option>
        ))}
      </SelectField>
      {status === "divided" && <p className="muted small">{strings.lineage.dividedHint}</p>}
      <TextField label={strings.plant.endReason} value={reason} onChange={setReason} />
      <Failed error={end.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-danger"
          disabled={end.isPending}
          onClick={() =>
            end.mutate(
              { status, ...(reason.trim() ? { reason: reason.trim() } : {}) },
              {
                onSuccess: (r) => {
                  toast.show(strings.plant.toasts.ended, undoEnd);
                  onDone(r.emptied_vessel);
                },
              },
            )
          }
        >
          {strings.plant.endSave}
        </button>
      </SheetFooter>
    </>
  );
}

/** Confirm putting a plant graduated too early back into its seed batch (UI like End). */
export function PutBackForm({ p }: { p: { id: string; name: string; species: { common: string } } }) {
  const back = useSingleFlight(useUngraduate(p.id));
  const toast = useToast();
  const navigate = useNavigate();
  return (
    <>
      <p className="muted small">{strings.plant.putBackHint(p.name, p.species.common)}</p>
      <Failed error={back.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-danger"
          disabled={back.isPending}
          onClick={() =>
            back.mutate(undefined, {
              onSuccess: (r) => {
                toast.show(strings.plant.toasts.putBack);
                navigate(`/batches/${r.batch.id}`, { replace: true });
              },
            })
          }
        >
          {strings.plant.putBack}
        </button>
      </SheetFooter>
    </>
  );
}

export function ArchivePrompt({ vessel, onDone }: { vessel: { id: string; name: string }; onDone: () => void }) {
  const archive = useSingleFlight(useArchiveVessel());
  const toast = useToast();
  return (
    <>
      <Failed error={archive.error} />
      <SheetFooter>
        <button
          type="button"
          className="button-main"
          disabled={archive.isPending}
          onClick={() =>
            archive.mutate(vessel.id, {
              onSuccess: () => {
                onDone();
                toast.show(strings.plant.toasts.archived);
              },
            })
          }
        >
          {strings.plant.archive}
        </button>
        <Button onClick={onDone}>{strings.plant.keep}</Button>
      </SheetFooter>
    </>
  );
}
