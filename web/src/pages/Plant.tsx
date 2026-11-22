import { Skeleton } from "../components/Skeleton";
import {
  effectiveProfile,
  END_STATUSES,
  type EndStatus,
  harvestWeeks,
  HEALTH_KINDS,
  HEALTH_SEVERITIES,
  type PlacementTarget,
  type PlantView,
  type Profile,
  relTime,
  siteLabel,
  type SpeciesStage,
  type TimelineEvent,
} from "@hydrocore/shared";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useSingleFlight } from "../api/singleFlight";
import {
  useAddHealthIssue,
  useAddJournal,
  useAddTreatment,
  useArchiveVessel,
  useEndPlant,
  useHarvests,
  useHealthIssues,
  useMovePlant,
  usePatchPlant,
  usePlant,
  useResolveIssue,
  useSetStage,
  useTimeline,
  useUndoEntry,
} from "../api/plantQueries";
import { type SpeciesView, usePlants, useSpecies, useSpeciesIcons, useSystem } from "../api/queries";
import { HarvestSheet } from "../components/HarvestSheet";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../components/fields";
import { Badge, Card, Segmented, TopBar } from "../components/kit";
import { LidMap } from "../components/LidMap";
import { PhotoInput } from "../components/PhotoInput";
import { SpotPicker, usePickerRooms } from "../components/SpotPicker";
import { locate, placeLabel } from "../components/spotPicker";
import { useWide } from "../useWide";
import { PlantIcon } from "../components/PlantIcon";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Tile } from "../components/Tile";
import { TimelineList } from "../components/Timeline";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { occupantsBySite } from "./Places";
import { EntrySheet } from "./History";

const NO_HARVEST: readonly string[] = ["germinating", "rooting", "seedling"];
const daysSince = (date: string) => Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000));

type SheetName = "harvest" | "note" | "photo" | "health" | "stage" | "move" | "more" | "end" | "targets";

export function Plant() {
  const { id = "" } = useParams();
  const plant = usePlant(id);
  const species = useSpecies(plant.data?.species.id ?? "");
  if (!plant.data) return (plant.error ? <p className="page muted">{errorText(plant.error)}</p> : <Skeleton kind="page" />);
  return <PlantPage p={plant.data} species={species.data} />;
}

function PlantPage({ p, species }: { p: PlantView; species?: SpeciesView }) {
  const iconOf = useSpeciesIcons();
  const timeline = useTimeline(p.id);
  const harvests = useHarvests(p.id);
  const issues = useHealthIssues(p.id);
  const toast = useToast();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [treating, setTreating] = useState<string | null>(null);
  const [archiveAsk, setArchiveAsk] = useState<{ id: string; name: string } | null>(null);
  const [entry, setEntry] = useState<TimelineEvent | null>(null);
  const alive = p.status === "alive";
  const stage = p.stage.stage;
  const close = () => setSheet(null);
  const pl = p.placement;
  const where = !pl ? strings.plants.notPlaced : pl.type === "vessel" ? pl.vessel_name : pl.system_name;
  const total = harvests.data?.stats.total_weight_g ?? 0;
  const events = timeline.data ?? [];

  return (
    <section className="page stack">
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={p.name} />
      <header className="hero">
        <PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} size={72} label={p.name} />
        <div className="hero-main">
          <h1 className="hero-title">{p.name}</h1>
          <div className="muted latin">{[p.species.latin ?? p.species.common, p.cultivar].filter(Boolean).join(" · ")}</div>
        </div>
      </header>
      <div className="chips">
        <span className="chip-pill">{strings.stages[stage] ?? stage}</span>
        <span className="chip-pill">{strings.plant.dayN(daysSince(p.acquired_at))}</span>
        <span className="chip-pill">{where}</span>
        {!alive && <Badge tone="plain">{strings.plants.endStatus[p.status as EndStatus]}</Badge>}
      </div>

      {issues.data
        ?.filter((i) => !i.resolved_at)
        .map((i) => (
          <OpenIssue key={i.id} plantId={p.id} issue={i} onTreat={() => setTreating(i.id)} />
        ))}

      <div className="tiles">
        {!NO_HARVEST.includes(stage) && <Tile icon="harvest" label={strings.plant.tiles.harvest} sub={total ? strings.plant.soFar(Math.round(total)) : undefined} onClick={() => setSheet("harvest")} />}
        <Tile icon="note" label={strings.plant.tiles.note} onClick={() => setSheet("note")} />
        <Tile icon="photo" label={strings.plant.tiles.photo} onClick={() => setSheet("photo")} />
        <Tile icon="health" label={strings.plant.tiles.health} onClick={() => setSheet("health")} />
        {alive && <Tile icon="stage" label={strings.plant.tiles.stage} sub={strings.stages[stage] ?? stage} onClick={() => setSheet("stage")} />}
        {alive && <Tile icon="move" label={strings.plant.tiles.move} onClick={() => setSheet("move")} />}
        {alive && <Tile icon="more" label={strings.plant.tiles.more} onClick={() => setSheet("more")} />}
      </div>

      {pl?.type === "site" && <WhereItSits p={p} systemId={pl.system_id} />}
      {harvests.data && harvests.data.stats.harvests > 0 && <HarvestCard data={harvests.data} endedAt={p.ended_at} />}
      {species && <CareTargets p={p} species={species} open={() => setSheet("targets")} />}

      <section className="stack-tight" aria-label={strings.plant.history}>
        <div className="section-h">
          <h2>{strings.plant.history}</h2>
          {events.length > 5 && <Link to={`/plants/${p.id}/history`}>{strings.plant.seeAll(events.length)}</Link>}
        </div>
        <Card pad>
          <TimelineList events={events.slice(0, 5)} onOpen={setEntry} />
        </Card>
      </section>

      <HarvestSheet open={sheet === "harvest"} plantId={p.id} plantName={p.name} onClose={close} />
      <Sheet open={sheet === "note"} title={strings.plant.noteTitle} sub={p.name} onClose={close}>
        <NoteForm plantId={p.id} onDone={close} />
      </Sheet>
      <Sheet open={sheet === "photo"} title={strings.photo.title} sub={p.name} onClose={close}>
        <PhotoInput
          ownerType="plant"
          ownerId={p.id}
          onDone={() => {
            close();
            toast.show(strings.plant.toasts.photo);
          }}
        />
      </Sheet>
      <Sheet open={sheet === "health"} title={strings.plant.healthTitle} sub={p.name} onClose={close}>
        <HealthForm plantId={p.id} onDone={close} />
      </Sheet>
      <Sheet open={sheet === "stage"} title={strings.plant.stageTitle} sub={p.name} onClose={close}>
        {species && <StageForm p={p} stages={species.stages} onDone={close} />}
      </Sheet>
      {sheet === "move" && (
        <MoveSheet
          p={p}
          onClose={close}
          onDone={(emptied) => {
            close();
            if (emptied) setArchiveAsk(emptied);
          }}
        />
      )}
      <Sheet open={sheet === "more"} title={p.name} onClose={close}>
        <button type="button" className="button-soft" onClick={() => setSheet("end")}>
          {strings.plant.end}
        </button>
      </Sheet>
      <Sheet open={sheet === "end"} title={strings.plant.endTitle} sub={p.name} onClose={close}>
        <EndForm
          plantId={p.id}
          onDone={(emptied) => {
            close();
            if (emptied) setArchiveAsk(emptied);
          }}
        />
      </Sheet>
      <Sheet open={sheet === "targets"} title={strings.plant.editOverrides} sub={strings.stages[stage] ?? stage} onClose={close}>
        {species && <TargetsForm p={p} species={species} onDone={close} />}
      </Sheet>
      <Sheet open={treating !== null} title={strings.plant.treatment} sub={p.name} onClose={() => setTreating(null)}>
        {treating && <TreatmentForm plantId={p.id} issueId={treating} onDone={() => setTreating(null)} />}
      </Sheet>
      <Sheet open={archiveAsk !== null} title={archiveAsk ? strings.plant.archivePrompt(archiveAsk.name) : ""} onClose={() => setArchiveAsk(null)} closeLabel={strings.plant.keep}>
        {archiveAsk && <ArchivePrompt vessel={archiveAsk} onDone={() => setArchiveAsk(null)} />}
      </Sheet>
      <EntrySheet plantId={p.id} event={entry} onClose={() => setEntry(null)} />
    </section>
  );
}

function OpenIssue({ plantId, issue, onTreat }: { plantId: string; issue: NonNullable<ReturnType<typeof useHealthIssues>["data"]>[number]; onTreat: () => void }) {
  const resolve = useSingleFlight(useResolveIssue(plantId));
  const toast = useToast();
  return (
    <div className="alert-card">
      <b>{issue.name}</b>
      <span className="muted small">
        {[strings.plant.since(relTime(issue.started_at)), strings.plant.treatments(issue.treatments.length)].join(" · ")}
      </span>
      <div className="alert-actions">
        <button type="button" className="button-soft" onClick={onTreat}>
          {strings.plant.treatment}
        </button>
        <button type="button" className="button-soft" disabled={resolve.isPending} onClick={() => resolve.mutate(issue.id, { onSuccess: () => toast.show(strings.plant.toasts.resolved) })}>
          {strings.plant.resolved}
        </button>
      </div>
    </div>
  );
}

function WhereItSits({ p, systemId }: { p: PlantView; systemId: string }) {
  const system = useSystem(systemId);
  const plants = usePlants({ system_id: systemId });
  const iconOf = useSpeciesIcons();
  const s = system.data;
  if (!s || s.layout.type !== "grid" || p.placement?.type !== "site") return null;
  return (
    <section className="stack-tight">
      <div className="section-h">
        <h2>{strings.plant.whereItSits}</h2>
        <span className="muted small">{siteLabel(s.layout, p.placement.site_key)}</span>
      </div>
      <LidMap layout={s.layout} keys={s.sites.filter((x) => x.status === "active").map((x) => x.site_key)} occupants={occupantsBySite(plants.data, s.id, iconOf)} here={p.id} size="full" />
    </section>
  );
}

function HarvestCard({ data, endedAt }: { data: NonNullable<ReturnType<typeof useHarvests>["data"]>; endedAt: string | null }) {
  const s = data.stats;
  const first = data.harvests.reduce<string | null>((a, h) => (a === null || h.time < a ? h.time : a), null);
  const weeks = harvestWeeks(first, endedAt ?? new Date().toISOString());
  const best = Math.max(0, ...s.per_week.map((w) => w.weight_g));
  const newRecord = data.harvests.some((h) => h.record && relTime(h.time) === "today");
  const g = (v: number) => `${Math.round(v)} g`;
  return (
    <section className="stack-tight">
      <div className="section-h">
        <h2>{strings.plant.harvests}</h2>
      </div>
      <Card pad>
        <div className="stat-row">
          <Stat value={g(s.total_weight_g)} label={strings.plant.total} />
          <Stat value={g(s.total_weight_g / weeks)} label={strings.plant.perWeek} />
          <Stat value={g(best)} label={strings.plant.bestWeek} />
        </div>
        {s.biggest_fruit_g !== null && (
          <div className="stat-row records">
            <Stat value={g(s.biggest_fruit_g)} label={strings.plant.biggest} extra={newRecord ? <Badge tone="ok">{strings.plant.newBadge}</Badge> : null} />
            <Stat value={g(s.smallest_fruit_g ?? 0)} label={strings.plant.smallest} />
            <Stat value={g(s.average_fruit_g ?? 0)} label={strings.plant.averageOf(data.harvests.reduce((a, h) => a + (h.fruits_g?.length ?? 0), 0))} />
          </div>
        )}
      </Card>
    </section>
  );
}

function Stat({ value, label, extra }: { value: string; label: string; extra?: ReactNode }) {
  return (
    <div className="stat">
      <b className="tabular">{value}</b>
      <span>
        {label} {extra}
      </span>
    </div>
  );
}

const METRICS = ["ph", "ec", "water_c"] as const;
const fmt = (r?: [number, number]) => (r ? `${r[0]}–${r[1]}` : "—");

function CareTargets({ p, species, open }: { p: PlantView; species: SpeciesView; open: () => void }) {
  const profile = effectiveProfile(species, p.stage.stage, p.care_overrides);
  const shown = METRICS.filter((m) => profile[m]);
  return (
    <details className="kit-card kit-card-pad disclosure">
      <summary>{strings.plant.careTargets}</summary>
      {shown.length === 0 && <p className="muted small">{strings.plant.noTargets}</p>}
      {shown.map((m) => (
        <div key={m} className="target-row">
          <span>{strings.species.metrics[m]}</span>
          <span className="muted tabular">{fmt(profile[m])}</span>
        </div>
      ))}
      {p.status === "alive" && (
        <button type="button" className="link-button" onClick={open}>
          {strings.plant.editOverrides}
        </button>
      )}
    </details>
  );
}

function TargetsForm({ p, species, onDone }: { p: PlantView; species: SpeciesView; onDone: () => void }) {
  const patch = useSingleFlight(usePatchPlant(p.id));
  const toast = useToast();
  const stage = p.stage.stage;
  const current = effectiveProfile(species, stage, p.care_overrides);
  const [d, setD] = useState(() => Object.fromEntries(METRICS.map((m) => [m, [str(current[m]?.[0]), str(current[m]?.[1])]])) as Record<(typeof METRICS)[number], [string, string]>);
  const save = () => {
    const prof: Profile = { ...(p.care_overrides[stage] ?? {}) };
    for (const m of METRICS) {
      const [lo, hi] = d[m];
      const a = num(lo), b = num(hi);
      if (a !== undefined && b !== undefined && Number.isFinite(a) && Number.isFinite(b)) prof[m] = [a, b];
      else delete prof[m];
    }
    patch.mutate({ care_overrides: { ...p.care_overrides, [stage]: prof } }, { onSuccess: () => (onDone(), toast.show(strings.plant.toasts.targets)) });
  };
  return (
    <>
      {METRICS.map((m) => (
        <div key={m} className="row-2">
          <NumberField decimal label={`${strings.species.metrics[m]} ${strings.plant.min}`} value={d[m][0]} onChange={(v) => setD({ ...d, [m]: [v, d[m][1]] })} />
          <NumberField decimal label={`${strings.species.metrics[m]} ${strings.plant.max}`} value={d[m][1]} onChange={(v) => setD({ ...d, [m]: [d[m][0], v] })} />
        </div>
      ))}
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      <button type="button" className="button-main" disabled={patch.isPending} onClick={save}>
        {strings.plant.overridesSave}
      </button>
    </>
  );
}

function Failed({ error }: { error: unknown }) {
  return error ? (
    <p className="form-error" role="alert">
      {errorText(error)}
    </p>
  ) : null;
}

function NoteForm({ plantId, onDone }: { plantId: string; onDone: () => void }) {
  const add = useSingleFlight(useAddJournal(plantId));
  const toast = useToast();
  const undo = useUndoEntry(plantId);
  const [text, setText] = useState("");
  return (
    <>
      <TextArea label={strings.plant.noteTitle} value={text} onChange={setText} />
      <Failed error={add.error} />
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
                toast.show(strings.plant.toasts.note, () => undo({ kind: "journal", entryId: r.id }));
              },
            },
          )
        }
      >
        {strings.plant.noteSave}
      </button>
    </>
  );
}

function HealthForm({ plantId, onDone }: { plantId: string; onDone: () => void }) {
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
      <TextField label={strings.plant.healthName} value={name} onChange={setName} />
      <div className="field">
        <span className="field-label">{strings.plant.healthSeverity}</span>
        <Segmented label={strings.plant.healthSeverity} value={severity} onChange={setSeverity} options={HEALTH_SEVERITIES.map((s) => ({ value: s, label: strings.severities[s] }))} />
      </div>
      <Failed error={add.error} />
      <button
        type="button"
        className="button-main"
        disabled={!name.trim() || add.isPending}
        onClick={() => add.mutate({ kind, name: name.trim(), severity }, { onSuccess: () => (onDone(), toast.show(strings.plant.toasts.health)) })}
      >
        {strings.plant.healthSave}
      </button>
    </>
  );
}

function TreatmentForm({ plantId, issueId, onDone }: { plantId: string; issueId: string; onDone: () => void }) {
  const add = useSingleFlight(useAddTreatment(plantId));
  const toast = useToast();
  const [what, setWhat] = useState("");
  return (
    <>
      <TextField label={strings.plant.treatmentWhat} value={what} onChange={setWhat} />
      <Failed error={add.error} />
      <button
        type="button"
        className="button-main"
        disabled={!what.trim() || add.isPending}
        onClick={() => add.mutate({ issueId, what: what.trim() }, { onSuccess: () => (onDone(), toast.show(strings.plant.toasts.treatment)) })}
      >
        {strings.plant.treatmentSave}
      </button>
    </>
  );
}

function StageForm({ p, stages, onDone }: { p: PlantView; stages: SpeciesStage[]; onDone: () => void }) {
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
      <Failed error={set.error} />
      <button type="button" className="button-main" disabled={stage === p.stage.stage || set.isPending} onClick={() => set.mutate({ stage }, { onSuccess: () => (onDone(), toast.show(strings.plant.toasts.stage)) })}>
        {strings.plant.stageSave}
      </button>
    </>
  );
}

const currentTarget = (p: PlantView): PlacementTarget | null =>
  !p.placement ? null : p.placement.type === "site" ? { type: "site", id: p.placement.site_id } : { type: "vessel", id: p.placement.vessel_id };

/** Move dialog/sheet with the three-step picker (UI design §11.7). */
function MoveSheet({ p, onClose, onDone }: { p: PlantView; onClose: () => void; onDone: (emptied: { id: string; name: string } | null) => void }) {
  const wide = useWide();
  const move = useSingleFlight(useMovePlant(p.id));
  const toast = useToast();
  const current = useMemo(() => currentTarget(p), [p.placement]);
  const [target, setTarget] = useState<PlacementTarget | null>(current);
  const rooms = usePickerRooms(current);
  const same = (target?.type ?? null) === (current?.type ?? null) && (target?.id ?? null) === (current?.id ?? null);
  const at = rooms ? locate(rooms, target) : null;
  const short = target === null ? strings.picker.takeOut : (at?.spot?.label ?? at?.container.name ?? "");
  const submit = () => move.mutate(target, { onSuccess: (r) => (toast.show(strings.plant.toasts.moved), onDone(r.emptied_vessel)) });
  const disabled = same || move.isPending;
  const footer = (
    <>
      {move.error && (
        <p className="form-error" role="alert">
          {errorText(move.error)}
        </p>
      )}
      {wide ? (
        <div className="move-foot">
          <span className="move-foot-to ellipsis">
            {target === null ? (
              <b>{strings.picker.takeOut}</b>
            ) : (
              <>
                <span className="muted">{strings.picker.to} </span>
                <b>{rooms ? placeLabel(rooms, target) : ""}</b>
              </>
            )}
          </span>
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
          <button type="button" className="button-main" disabled={disabled} onClick={submit}>
            {strings.picker.moveHere}
          </button>
        </div>
      ) : (
        <button type="button" className="button-main" disabled={disabled} onClick={submit}>
          {target === null ? strings.picker.takeOut : strings.picker.moveTo(short)}
        </button>
      )}
    </>
  );
  return (
    <Sheet open title={strings.plant.moveTitleOf(p.name)} sub={rooms ? strings.plant.nowIn(placeLabel(rooms, current)) : undefined} onClose={onClose} size="wide" footer={footer}>
      <SpotPicker value={target} current={current} onChange={setTarget} />
    </Sheet>
  );
}

function EndForm({ plantId, onDone }: { plantId: string; onDone: (emptied: { id: string; name: string } | null) => void }) {
  const end = useSingleFlight(useEndPlant(plantId));
  const toast = useToast();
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
      <TextField label={strings.plant.endReason} value={reason} onChange={setReason} />
      <Failed error={end.error} />
      <button
        type="button"
        className="button-danger"
        disabled={end.isPending}
        onClick={() => end.mutate({ status, ...(reason.trim() ? { reason: reason.trim() } : {}) }, { onSuccess: (r) => (toast.show(strings.plant.toasts.ended), onDone(r.emptied_vessel)) })}
      >
        {strings.plant.endSave}
      </button>
    </>
  );
}

function ArchivePrompt({ vessel, onDone }: { vessel: { id: string; name: string }; onDone: () => void }) {
  const archive = useSingleFlight(useArchiveVessel());
  const toast = useToast();
  return (
    <>
      <Failed error={archive.error} />
      <button type="button" className="button-main" disabled={archive.isPending} onClick={() => archive.mutate(vessel.id, { onSuccess: () => (onDone(), toast.show(strings.plant.toasts.archived)) })}>
        {strings.plant.archive}
      </button>
    </>
  );
}
