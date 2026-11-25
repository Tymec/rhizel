import {
  DEFAULT_RECOVERY_DAYS,
  PLANT_ORIGINS,
  type PlacementTarget,
  type PlantOrigin,
  type PlantTracking,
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
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { SpotPicker } from "../components/SpotPicker";
import { strings } from "../strings";
import { ParentPicker, SettleSwitch } from "./plant/modifiers";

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
  parentId: string;
  /** null: the default for the origin (on for a division). */
  settling: boolean | null;
  tracking: PlantTracking;
};

/** Direct route fallback (/plants/new, /plants/new?site=…): same form as AddPlantSheet. */
export function AddPlant() {
  const list = useSpeciesList();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  return (
    <section className="page page-narrow stack">
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={strings.plants.add} />
      <PageTitle title={strings.plants.add} />
      {list.error && <p className="form-error">{errorText(list.error)}</p>}
      {list.data && list.data.length > 0 && (
        <div className="form-surface">
          <AddPlantForm
            species={list.data}
            siteId={params.get("site")}
            onSaved={(id) => navigate(`/plants/${id}`, { replace: true })}
          />
        </div>
      )}
    </section>
  );
}

/** Focused dialog for adding a plant from Plants or an empty system spot (UI design §11.1). */
export function AddPlantSheet({
  open,
  siteId = null,
  sub,
  onClose,
}: {
  open: boolean;
  siteId?: string | null;
  sub?: string;
  onClose: () => void;
}) {
  if (!open) return null;
  return <AddPlantDialog siteId={siteId} sub={sub} onClose={onClose} />;
}

function AddPlantDialog({ siteId, sub, onClose }: { siteId: string | null; sub?: string; onClose: () => void }) {
  const list = useSpeciesList();
  const navigate = useNavigate();
  if (list.error || !list.data) {
    return (
      <Sheet open size="wide" title={strings.plants.add} sub={sub} onClose={onClose}>
        {list.error ? <p className="form-error">{errorText(list.error)}</p> : <Skeleton kind="rows" rows={4} />}
      </Sheet>
    );
  }
  return (
    <AddPlantForm
      species={list.data}
      siteId={siteId}
      onSaved={(id) => {
        onClose();
        navigate(`/plants/${id}`);
      }}
      renderLayout={(body, footer) => (
        <Sheet open size="wide" title={strings.plants.add} sub={sub} onClose={onClose} footer={footer}>
          {body}
        </Sheet>
      )}
    />
  );
}

function AddPlantForm({
  species,
  siteId,
  onSaved,
  renderLayout,
}: {
  species: SpeciesView[];
  siteId: string | null;
  onSaved: (id: string) => void;
  renderLayout?: (body: import("react").ReactNode, footer: import("react").ReactNode) => import("react").ReactNode;
}) {
  const create = useCreatePlant();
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
    target: siteId ? { type: "site", id: siteId } : null,
    notes: "",
    parentId: "",
    settling: null,
    tracking: "full",
  };
  const fromParent = (o: PlantOrigin) => o === "division" || o === "cutting";
  const settles = (d: Draft) =>
    d.tracking === "full" && fromParent(d.origin) && (d.settling ?? d.origin === "division");

  return (
    <SaveForm
      initial={initial}
      submitLabel={strings.actions.add}
      renderLayout={renderLayout}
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
          ...(fromParent(d.origin) && d.parentId ? { parent_plant_id: d.parentId } : {}),
          ...(d.tracking === "display" ? { tracking: "display" as const } : {}),
          settling_in: settles(d),
        })
      }
      onSaved={(p) => onSaved((p as { id: string }).id)}
      render={(d, set) => {
        const sp = find(d.speciesId);
        // Species or origin changed → the stage follows startingStage again.
        const reStage = (next: Draft) => set({ ...next, stage: startingStage(find(next.speciesId), next.origin) });
        return (
          <>
            <div className="form-grid-2">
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
            </div>
            <div className="form-grid-2">
              <TextField
                label={strings.plants.cultivar}
                value={d.cultivar}
                onChange={(cultivar) => set({ ...d, cultivar })}
              />
              <DateField
                label={strings.plants.acquired}
                value={d.acquired ?? today}
                today={today}
                onChange={(acquired) => set({ ...d, acquired })}
              />
            </div>
            <div className="form-grid-2">
              <div className="field">
                <span className="field-label">{strings.plants.origin}</span>
                <Segmented
                  label={strings.plants.origin}
                  value={d.origin}
                  onChange={(origin) => reStage({ ...d, origin })}
                  options={PLANT_ORIGINS.map((o) => ({ value: o, label: strings.plants.origins[o] }))}
                />
              </div>
              {d.tracking === "full" && (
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
              )}
            </div>
            {fromParent(d.origin) && (
              <ParentPicker value={d.parentId} onChange={(parentId) => set({ ...d, parentId })} />
            )}
            {d.tracking === "full" && (d.origin === "division" || d.origin === "cutting") && (
              <SettleSwitch
                origin={d.origin}
                days={sp.profiles.default?.recovery_days ?? DEFAULT_RECOVERY_DAYS}
                on={settles(d)}
                onChange={(settling) => set({ ...d, settling })}
              />
            )}
            <div className="field">
              <span className="field-label">{strings.lineage.tracking}</span>
              <Segmented
                label={strings.lineage.tracking}
                value={d.tracking}
                onChange={(tracking) => set({ ...d, tracking })}
                options={[
                  { value: "full" as const, label: strings.lineage.growing },
                  { value: "display" as const, label: strings.lineage.displayOnly },
                ]}
              />
              <small className="muted">{strings.lineage.trackingHint}</small>
            </div>
            <div className="form-section-box">
              <SpotPicker label={strings.plants.where} value={d.target} onChange={(target) => set({ ...d, target })} />
            </div>
            <TextArea label={strings.plants.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />
          </>
        );
      }}
    />
  );
}
