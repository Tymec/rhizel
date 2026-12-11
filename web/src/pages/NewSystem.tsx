import { CREATABLE_TYPES, type CreatableType, initialStatus, ROLES_FOR, siteKeys, waterRisk } from "@rhizel/shared";
import { useNavigate, useSearchParams } from "react-router";
import { useCreateSystem, useLocations, useRacks } from "../api/queries";
import { AreaSelect } from "../components/areas/AreaSelect";
import { SelectField, TextArea, TextField } from "../components/fields";
import { UsageSection, type UseRow } from "../components/gear/UsageSection";
import { PageTitle, TopBar } from "../components/kit";
import { SaveForm } from "../components/SaveForm";
import {
  type ContainerDraft,
  ContainerFields,
  defaultLayout,
  emptyContainer,
  FitErrors,
  fitErrors,
  type LayoutDraft,
  LayoutFields,
  SiteMap,
  toContainer,
  toLayout,
} from "../components/systemForm";
import { strings } from "../strings";

type Draft = {
  type: CreatableType;
  name: string;
  location_id: string;
  rack_id: string;
  /** An area of the room, "" for none. */
  area_id: string;
  notes: string;
  container: ContainerDraft;
  layout: LayoutDraft;
  /** The medium it was set up with. */
  uses: UseRow[];
};

/** Everything the form needs to know about the current draft, derived on every render. */
function derive(d: Draft) {
  const container = toContainer(d.container);
  const layout = toLayout(d.layout);
  const errors = fitErrors(container, layout);
  const valid =
    d.name.trim() !== "" && d.location_id !== "" && container !== null && layout !== null && errors.length === 0;
  return { container, layout, errors, valid };
}

export function NewSystem() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const locations = useLocations();
  const create = useCreateSystem();

  const initial: Draft = {
    type: "dwc",
    name: "",
    location_id: params.get("location_id") ?? "",
    rack_id: params.get("rack_id") ?? "",
    area_id: "",
    notes: "",
    container: emptyContainer,
    layout: defaultLayout,
    uses: [],
  };

  return (
    <section className="page stack">
      <TopBar
        backTo={params.get("location_id") ? `/places/${params.get("location_id")}` : "/places"}
        backLabel={strings.pages.places}
        title={strings.system.newTitle}
      />
      <PageTitle title={strings.system.newTitle} />
      <SaveForm
        initial={initial}
        canSubmit={(d) => derive(d).valid}
        onSave={(d) => {
          const { container, layout } = derive(d);
          return create.mutateAsync({
            location_id: d.location_id,
            rack_id: d.rack_id || null,
            ...(d.area_id ? { area_id: d.area_id } : {}),
            type: d.type,
            name: d.name.trim(),
            ...(container ? { container } : {}),
            layout: layout!,
            ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
            ...(d.uses.length ? { uses: d.uses } : {}),
          });
        }}
        onSaved={(view) => navigate(`/systems/${(view as { id: string }).id}`, { replace: true })}
        render={(d, set) => <NewSystemFields d={d} set={set} rooms={locations.data ?? []} />}
      />
    </section>
  );
}

function NewSystemFields({
  d,
  set,
  rooms,
}: {
  d: Draft;
  set: (d: Draft) => void;
  rooms: { id: string; name: string }[];
}) {
  const racks = useRacks(d.location_id || undefined);
  const { container, layout, errors } = derive(d);
  const isSoil = d.type === "soil_pot";
  const risk = waterRisk(d.type, container ?? undefined);

  return (
    <div className="new-system-cols">
      <div className="stack">
        <div className="form-surface stack">
          <div className="form-grid-2">
            <SelectField
              label={strings.system.type}
              required
              value={d.type}
              onChange={(v) => set({ ...d, type: v as CreatableType })}
            >
              {CREATABLE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {strings.systemTypes[t]}
                </option>
              ))}
            </SelectField>
            <TextField label={strings.system.name} required value={d.name} onChange={(v) => set({ ...d, name: v })} />
          </div>
          <div className={(racks.data?.length ?? 0) > 0 ? "form-grid-2" : undefined}>
            <SelectField
              label={strings.system.room}
              required
              value={d.location_id}
              onChange={(v) => set({ ...d, location_id: v, rack_id: "", area_id: "" })}
            >
              <option value="" disabled>
                {strings.system.unknownRoom}
              </option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
            {(racks.data?.length ?? 0) > 0 && (
              <SelectField label={strings.system.rack} value={d.rack_id} onChange={(v) => set({ ...d, rack_id: v })}>
                <option value="">{strings.system.noRack}</option>
                {racks.data!.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
          <AreaSelect
            locationId={d.location_id}
            roomName={rooms.find((r) => r.id === d.location_id)?.name ?? ""}
            value={d.area_id}
            onChange={(v) => set({ ...d, area_id: v })}
          />
          <TextArea label={strings.system.notes} value={d.notes} onChange={(v) => set({ ...d, notes: v })} />
        </div>

        <ContainerFields
          draft={d.container}
          set={(c) => set({ ...d, container: c })}
          volumeLabel={isSoil ? strings.container.potSize : strings.container.waterVolume}
          volumeHint={isSoil ? strings.container.potSizeHint : undefined}
        />
        <LayoutFields draft={d.layout} set={(l) => set({ ...d, layout: l })} />
        <UsageSection roles={ROLES_FOR.medium} value={d.uses} onChange={(uses) => set({ ...d, uses })} />
        <FitErrors errors={errors} />
      </div>

      <aside className="preview-card">
        <div className="form-card-title">{strings.layout.preview}</div>
        {layout && errors.length === 0 ? (
          <div className="preview-map-wrap">
            <SiteMap layout={layout} keys={siteKeys(layout)} testId="site-preview" />
          </div>
        ) : (
          <p className="muted small">{strings.layout.fixToPreview}</p>
        )}
        <div className="preview-meta">
          <span>
            {strings.waterRisk.label}: <b>{strings.waterRisk.levels[risk]}</b>
          </span>
          <span className="muted small">{strings.waterRisk.startsAs(strings.statuses[initialStatus(risk)]!)}</span>
        </div>
      </aside>
    </div>
  );
}
