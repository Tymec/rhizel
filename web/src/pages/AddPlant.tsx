import {
  PLANT_ORIGINS,
  type PlacementTarget,
  type PlantOrigin,
  type SpeciesStage,
  startingStage,
} from "@rhizel/shared";
import { useNavigate, useSearchParams } from "react-router";
import { type SpeciesView, useCreatePlant, useSpeciesList } from "../api/queries";
import { useToday } from "../components/care/careWords";
import { DateField } from "../components/DateField";
import { SelectField, TextArea, TextField } from "../components/fields";
import { PageTitle, Segmented, TopBar } from "../components/kit";
import { errorText, SaveForm } from "../components/SaveForm";
import { SpotPicker } from "../components/SpotPicker";
import { strings } from "../strings";

type Draft = {
  name: string;
  speciesId: string;
  cultivar: string;
  origin: PlantOrigin;
  stage: SpeciesStage;
  /** null until picked, so it follows Settings' today when Settings finishes loading. */
  acquired: string | null;
  target: PlacementTarget | null;
  notes: string;
};

export function AddPlant() {
  const list = useSpeciesList();
  return (
    <section className="page page-narrow stack">
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={strings.plants.add} />
      <PageTitle title={strings.plants.add} />
      {list.error && <p className="form-error">{errorText(list.error)}</p>}
      {list.data && list.data.length > 0 && <AddPlantForm species={list.data} />}
    </section>
  );
}

function AddPlantForm({ species }: { species: SpeciesView[] }) {
  const create = useCreatePlant();
  // Opened from an empty spot on a system: ?site=<site id>.
  const [params] = useSearchParams();
  const site = params.get("site");
  const navigate = useNavigate();
  const find = (id: string) => species.find((s) => s.id === id) ?? species[0]!;
  const first = species[0]!;
  const today = useToday();
  const initial: Draft = {
    name: "",
    speciesId: first.id,
    cultivar: "",
    origin: "bought",
    stage: startingStage(first, "bought"),
    acquired: null,
    target: site ? { type: "site", id: site } : null,
    notes: "",
  };

  return (
    <SaveForm
      initial={initial}
      submitLabel={strings.plants.add}
      canSubmit={(d) => d.name.trim() !== ""}
      onSave={(d) =>
        create.mutateAsync({
          name: d.name.trim(),
          species_id: d.speciesId,
          ...(d.cultivar.trim() ? { cultivar: d.cultivar.trim() } : {}),
          origin: d.origin,
          stage: d.stage,
          acquired_at: d.acquired ?? today,
          target: d.target,
          ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
        })
      }
      onSaved={(p) => navigate(`/plants/${(p as { id: string }).id}`, { replace: true })}
      render={(d, set) => {
        const sp = find(d.speciesId);
        // Species or origin changed → the stage follows startingStage again.
        const reStage = (next: Draft) => set({ ...next, stage: startingStage(find(next.speciesId), next.origin) });
        return (
          <>
            <TextField label={strings.plants.name} value={d.name} onChange={(name) => set({ ...d, name })} />
            <SelectField
              label={strings.plants.species}
              value={d.speciesId}
              onChange={(speciesId) => reStage({ ...d, speciesId })}
            >
              {species.map((s) => (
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
            <div className="field">
              <span className="field-label">{strings.plants.origin}</span>
              <Segmented
                label={strings.plants.origin}
                value={d.origin}
                onChange={(origin) => reStage({ ...d, origin })}
                options={PLANT_ORIGINS.map((o) => ({ value: o, label: strings.plants.origins[o] }))}
              />
            </div>
            <SelectField
              label={strings.plants.stage}
              value={d.stage}
              onChange={(stage) => set({ ...d, stage: stage as SpeciesStage })}
            >
              {sp.stages.map((s) => (
                <option key={s} value={s}>
                  {strings.stages[s] ?? s}
                </option>
              ))}
            </SelectField>
            <DateField
              label={strings.plants.acquired}
              value={d.acquired ?? today}
              today={today}
              onChange={(acquired) => set({ ...d, acquired })}
            />
            <SpotPicker label={strings.plants.where} value={d.target} onChange={(target) => set({ ...d, target })} />
            <TextArea label={strings.plants.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />
          </>
        );
      }}
    />
  );
}
