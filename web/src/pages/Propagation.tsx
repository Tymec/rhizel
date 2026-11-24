import {
  type BatchView,
  daysBetween,
  VESSEL_KINDS,
  VESSEL_MEDIA,
  type VesselKind,
  type VesselMedium,
  type VesselView,
} from "@rhizel/shared";
import { type CSSProperties, useState } from "react";
import { Link } from "react-router";
import { type CareSummary, useCareSummary } from "../api/careQueries";
import { useBatches, useCreateBatch, useCreateVessel } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesIcons, useSpeciesList, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { kindLabel, useDaysSince, useToday } from "../components/care/careWords";
import { DateField } from "../components/DateField";
import { NumberField, num, SelectField, TextField } from "../components/fields";
import { Icon, type IconName } from "../components/icons";
import { Badge, Panel, Row } from "../components/kit";
import { PlantIcon } from "../components/PlantIcon";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";

export function BatchRow({ b, common }: { b: BatchView; common: string }) {
  const daysSince = useDaysSince();
  const iconOf = useSpeciesIcons();
  const alive = b.counts.at(-1)?.alive ?? 0;
  return (
    <Row
      to={`/batches/${b.id}`}
      lead={<PlantIcon icon={iconOf(b.species_id)} label={common} />}
      title={[common, b.cultivar].filter(Boolean).join(" · ")}
      sub={strings.propagation.batchRow(alive, b.sown_count, daysSince(b.sown_at))}
      side={
        b.germination_rate !== null ? <Badge tone="ok">{strings.propagation.percent(b.germination_rate)}</Badge> : null
      }
    />
  );
}

export const VESSEL_ICON: Record<VesselKind, IconName> = {
  cube_tray: "tray",
  jar: "jar",
  glass: "glass",
  pot: "pot",
  other: "propagate",
};

/** A seed batch as a card with a sprouted bar (UI design §11.6). */
function BatchCard({ b, common }: { b: BatchView; common: string }) {
  const daysSince = useDaysSince();
  const alive = b.counts.at(-1)?.alive ?? 0;
  const pct = b.sown_count ? Math.min(100, Math.round((alive / b.sown_count) * 100)) : 0;
  return (
    <Link to={`/batches/${b.id}`} className="batch-card pressable">
      <span className="batch-card-top">
        <b className="ellipsis">{[common, b.cultivar].filter(Boolean).join(" · ")}</b>
        <span className="muted">{strings.propagation.batchDay(daysSince(b.sown_at))}</span>
      </span>
      <span className="bar" role="img" aria-label={strings.propagation.sproutedAria(alive, b.sown_count)}>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="batch-card-counts muted tabular">
        <span>{strings.propagation.sprouted(alive, b.sown_count)}</span>
        <span>{strings.propagation.leftToGraduate(b.remaining)}</span>
      </span>
    </Link>
  );
}

/** The vessel's next care as a pill (UI design §11.6): "Mist today" amber, "In 3 d" green. */
function CarePill({ sum }: { sum: CareSummary[string] | undefined }) {
  const today = useToday();
  const w = sum?.worst;
  if (!w || w.state === "none") return null;
  const text = strings.care.pill(kindLabel(w.kind, w.text), daysBetween(today, w.due));
  return <Badge tone={w.state === "overdue" ? "warn" : "ok"}>{text}</Badge>;
}

/** One panel per vessel, in room order (UI design §11.6). */
export function Propagation() {
  const daysSince = useDaysSince();
  const [archived, setArchived] = useState(false);
  const vessels = useVessels(archived ? { include_archived: "true" } : {});
  const locations = useLocations();
  const batches = useBatches({ status: "active" });
  const plants = usePlants();
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  const wide = useWide();
  const summary = useCareSummary();
  const [sheet, setSheet] = useState<{ kind: "vessel" } | { kind: "batch"; vesselId: string } | null>(null);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const rooms = locations.data ?? [];
  const ordered = rooms.flatMap((l) =>
    (vessels.data ?? []).filter((v) => v.location_id === l.id).map((v) => ({ v, room: l.name })),
  );
  const young = (plants.data ?? []).filter((p) => p.status === "alive" && p.placement?.type === "vessel");
  const active = vessels.data?.filter((v) => v.status === "active") ?? [];

  return (
    <section className="page stack">
      <header className="page-head">
        <div className="page-head-main">
          <h1>{strings.pages.propagation}</h1>
          {vessels.data && (
            <p className="muted">
              {strings.propagation.summary(active.length, batches.data?.length ?? 0, young.length)}
            </p>
          )}
        </div>
        {wide ? (
          <button type="button" className="button-outline" onClick={() => setSheet({ kind: "vessel" })}>
            <Icon name="plus" size={18} />
            {strings.propagation.addVessel}
          </button>
        ) : (
          <button
            type="button"
            className="square-button"
            aria-label={strings.propagation.addVessel}
            onClick={() => setSheet({ kind: "vessel" })}
          >
            <Icon name="plus" size={20} />
          </button>
        )}
      </header>
      {(vessels.error ?? locations.error) && (
        <p className="form-error">{errorText(vessels.error ?? locations.error)}</p>
      )}
      {(!vessels.data || !locations.data) && !vessels.error && !locations.error && <Skeleton kind="cards" rows={2} />}
      {vessels.data && locations.data && vessels.data.length === 0 && (
        <p className="muted">{strings.propagation.none}</p>
      )}
      <div className="vessel-panels stagger">
        {ordered.map(({ v, room }, i) => {
          const vb = batches.data?.filter((b) => b.vessel_id === v.id) ?? [];
          const vp = young.filter((p) => p.placement?.type === "vessel" && p.placement.vessel_id === v.id);
          const isActive = v.status === "active";
          return (
            <div key={v.id} style={{ "--i": i } as CSSProperties}>
              <Panel
                label={v.name}
                title={
                  <Link to={`/vessels/${v.id}`} className="vessel-head">
                    <span className="vessel-tile">
                      <Icon name={VESSEL_ICON[v.kind]} size={24} />
                    </span>
                    <span className="vessel-head-text">
                      <b className="ellipsis">{v.name}</b>
                      <small className="muted">
                        {strings.propagation.vesselMeta(
                          room,
                          strings.propagation.kinds[v.kind],
                          strings.propagation.media[v.medium],
                        )}
                      </small>
                    </span>
                    <CarePill sum={summary.data?.[`vessel:${v.id}`]} />
                  </Link>
                }
                action={
                  isActive && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setSheet({ kind: "batch", vesselId: v.id })}
                    >
                      <Icon name="plus" size={16} />
                      {strings.propagation.newBatch}
                    </button>
                  )
                }
              >
                {!isActive && <p className="muted small">{strings.propagation.archived}</p>}
                {vb.map((b) => (
                  <BatchCard key={b.id} b={b} common={common(b.species_id)} />
                ))}
                {vp.length > 0 && (
                  <div className="young-row">
                    {vp.slice(0, 8).map((p) => (
                      <Link key={p.id} to={`/plants/${p.id}`} aria-label={p.name} title={p.name} className="young-tile">
                        <PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />
                      </Link>
                    ))}
                    <span className="muted small">
                      {vp.length === 1
                        ? strings.propagation.oneYoung(vp[0]!.name, daysSince(vp[0]!.acquired_at))
                        : strings.propagation.youngPlants(vp.length)}
                    </span>
                  </div>
                )}
                {isActive && vb.length + vp.length === 0 && (
                  <p className="muted small">{strings.propagation.emptyVessel}</p>
                )}
              </Panel>
            </div>
          );
        })}
      </div>
      <button type="button" className="link-button" onClick={() => setArchived((a) => !a)}>
        {archived ? strings.propagation.hideArchived : strings.propagation.showArchived}
      </button>
      <Sheet open={sheet?.kind === "vessel"} title={strings.propagation.addVessel} onClose={() => setSheet(null)}>
        {sheet?.kind === "vessel" && <VesselForm onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet
        open={sheet?.kind === "batch"}
        title={strings.propagation.newBatch}
        sub={sheet?.kind === "batch" ? vessels.data?.find((v) => v.id === sheet.vesselId)?.name : undefined}
        onClose={() => setSheet(null)}
      >
        {sheet?.kind === "batch" && (
          <BatchForm vessels={active} vesselId={sheet.vesselId} onDone={() => setSheet(null)} />
        )}
      </Sheet>
    </section>
  );
}

function VesselForm({ onDone }: { onDone: () => void }) {
  const create = useSingleFlight(useCreateVessel());
  const locations = useLocations();
  const toast = useToast();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<VesselKind>("cube_tray");
  const [medium, setMedium] = useState<VesselMedium>("rockwool");
  const [room, setRoom] = useState("");
  const locationId = room || locations.data?.[0]?.id || "";
  return (
    <>
      <TextField label={strings.propagation.vesselName} value={name} onChange={setName} />
      <SelectField label={strings.propagation.room} value={locationId} onChange={setRoom}>
        {locations.data?.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </SelectField>
      <SelectField label={strings.propagation.vesselKind} value={kind} onChange={(v) => setKind(v as VesselKind)}>
        {VESSEL_KINDS.map((k) => (
          <option key={k} value={k}>
            {strings.propagation.kinds[k]}
          </option>
        ))}
      </SelectField>
      <SelectField
        label={strings.propagation.vesselMedium}
        value={medium}
        onChange={(v) => setMedium(v as VesselMedium)}
      >
        {VESSEL_MEDIA.map((m) => (
          <option key={m} value={m}>
            {strings.propagation.media[m]}
          </option>
        ))}
      </SelectField>
      {create.error && (
        <p className="form-error" role="alert">
          {errorText(create.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        disabled={!name.trim() || !locationId || create.isPending}
        onClick={() =>
          create.mutate(
            { name: name.trim(), kind, medium, location_id: locationId },
            {
              onSuccess: () => {
                onDone();
                toast.show(strings.propagation.saveVessel);
              },
            },
          )
        }
      >
        {strings.propagation.saveVessel}
      </button>
    </>
  );
}

export function BatchForm({
  vessels,
  vesselId,
  onDone,
}: {
  vessels: VesselView[];
  vesselId?: string;
  onDone: () => void;
}) {
  const create = useSingleFlight(useCreateBatch());
  const species = useSpeciesList();
  const toast = useToast();
  const [vessel, setVessel] = useState(vesselId ?? vessels[0]?.id ?? "");
  const [sp, setSp] = useState("");
  const [cultivar, setCultivar] = useState("");
  const [count, setCount] = useState("10");
  const today = useToday();
  // null until picked, so it follows Settings' today when Settings finishes loading.
  const [sownAt, setSownAt] = useState<string | null>(null);
  const speciesId = sp || species.data?.[0]?.id || "";
  const n = num(count);
  return (
    <>
      {!vesselId && (
        <SelectField label={strings.propagation.vessel} value={vessel} onChange={setVessel}>
          {vessels.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </SelectField>
      )}
      <SelectField label={strings.batch.species} value={speciesId} onChange={setSp}>
        {species.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.names.common}
          </option>
        ))}
      </SelectField>
      <TextField label={strings.batch.cultivar} value={cultivar} onChange={setCultivar} />
      <NumberField label={strings.batch.sownCount} value={count} onChange={setCount} />
      <DateField label={strings.batch.sownAt} value={sownAt ?? today} today={today} onChange={setSownAt} />
      {create.error && (
        <p className="form-error" role="alert">
          {errorText(create.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        disabled={!vessel || !speciesId || !n || n < 1 || create.isPending}
        onClick={() =>
          create.mutate(
            {
              vessel_id: vessel,
              species_id: speciesId,
              sown_count: n!,
              sown_at: sownAt ?? today,
              ...(cultivar.trim() ? { cultivar: cultivar.trim() } : {}),
            },
            {
              onSuccess: () => {
                onDone();
                toast.show(strings.batch.save);
              },
            },
          )
        }
      >
        {strings.batch.save}
      </button>
    </>
  );
}
