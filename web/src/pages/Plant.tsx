import {
  type CareKind,
  END_STATUSES,
  type EndStatus,
  effectiveProfile,
  HEALTH_KINDS,
  HEALTH_SEVERITIES,
  harvestWeeks,
  lastWeeks,
  type PlacementTarget,
  type PlantView,
  type Profile,
  relTime,
  type SpeciesStage,
  siteLabel,
  type TimelineEvent,
} from "@hydrocore/shared";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { type Scope, useCareStatus } from "../api/careQueries";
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
import { type SpeciesView, usePlants, useSpecies, useSpeciesIcons, useSpeciesList, useSystem } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { CountUp } from "../components/CountUp";
import { CareTiles, useCareLogger } from "../components/care/CareTiles";
import { CARE_ICON, careSub, kindLabel, useToday } from "../components/care/careWords";
import { ReadingsCard } from "../components/care/ReadingsCard";
import { NumberField, num, SelectField, str, TextArea, TextField } from "../components/fields";
import { HarvestSheet } from "../components/HarvestSheet";
import { Icon, type IconName, PlantGlyph } from "../components/icons";
import { Badge, Card, Segmented, TopBar } from "../components/kit";
import { LidMap } from "../components/LidMap";
import { PhotoInput } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { SpotPicker, usePickerRooms } from "../components/SpotPicker";
import { locate, placeLabel } from "../components/spotPicker";
import { Tile } from "../components/Tile";
import { TimelineList } from "../components/Timeline";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { EntrySheet, FILTERS, type Filter } from "./History";
import { occupantsBySite } from "./Places";

const NO_HARVEST: readonly string[] = ["germinating", "rooting", "seedling"];
const daysSince = (date: string) => Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000));

type SheetName = "harvest" | "note" | "photo" | "health" | "stage" | "move" | "more" | "details" | "end" | "targets";

export function Plant() {
  const { id = "" } = useParams();
  const plant = usePlant(id);
  const species = useSpecies(plant.data?.species.id ?? "");
  if (!plant.data)
    return plant.error ? <p className="page muted">{errorText(plant.error)}</p> : <Skeleton kind="page" />;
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
  const wide = useWide();
  const careScope = useMemo(() => ({ type: "plant" as const, id: p.id }), [p.id]);
  const careLog = useCareLogger();

  const openIssues = issues.data?.filter((i) => !i.resolved_at) ?? [];
  const hasHarvests = !!harvests.data && harvests.data.stats.harvests > 0;
  const canHarvest = !NO_HARVEST.includes(stage);
  const issueCards = openIssues.map((i) => (
    <OpenIssue key={i.id} plantId={p.id} issue={i} onTreat={() => setTreating(i.id)} />
  ));
  const placeLink = !pl ? null : pl.type === "vessel" ? `/vessels/${pl.vessel_id}` : `/systems/${pl.system_id}`;

  return (
    <section className={wide ? "page stack plant-wide" : "page stack"}>
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={p.name} />
      {wide ? (
        <>
          <header className="plant-hero">
            <div className="plant-pic">
              {p.photo_thumb ? (
                <img src={p.photo_thumb} alt={p.name} />
              ) : (
                <PlantGlyph name={iconOf(p.species.id)} size={120} />
              )}
              <button type="button" className="plant-pic-add" onClick={() => setSheet("photo")}>
                <Icon name="photo" size={16} />
                {strings.plant.addPhoto}
              </button>
            </div>
            <div className="plant-hero-main">
              <div>
                <h1 className="plant-name">{p.name}</h1>
                <div className="muted latin">
                  {[p.species.latin ?? p.species.common, p.cultivar].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="chips">
                <span className="chip-pill chip-soft">
                  {strings.plant.stageDay(strings.stages[stage] ?? stage, daysSince(p.acquired_at))}
                </span>
                {placeLink ? (
                  <Link to={placeLink} className="chip-pill chip-link">
                    {where}
                  </Link>
                ) : (
                  <span className="chip-pill">{where}</span>
                )}
                {openIssues.map((i) => (
                  <span key={i.id} className="chip-pill chip-warn">
                    {strings.plant.issueChip(i.name, i.treatments.length > 0)}
                  </span>
                ))}
                {!alive && <Badge tone="plain">{strings.plants.endStatus[p.status as EndStatus]}</Badge>}
              </div>
              {hasHarvests && <HeroStats data={harvests.data!} endedAt={p.ended_at} />}
              <div className="plant-actions">
                {canHarvest && (
                  <button type="button" className="button-primary" onClick={() => setSheet("harvest")}>
                    <Icon name="harvest" size={19} />
                    {strings.plant.tiles.harvest}
                  </button>
                )}
                <Action icon="note" label={strings.plant.tiles.note} onClick={() => setSheet("note")} />
                <Action icon="photo" label={strings.plant.tiles.photo} onClick={() => setSheet("photo")} />
                <Action icon="health" label={strings.plant.tiles.health} onClick={() => setSheet("health")} />
                {alive && <Action icon="stage" label={strings.plant.tiles.stage} onClick={() => setSheet("stage")} />}
                {alive && <Action icon="move" label={strings.plant.tiles.move} onClick={() => setSheet("move")} />}
                {alive && <Action icon="more" label={strings.plant.tiles.more} onClick={() => setSheet("more")} />}
              </div>
            </div>
          </header>
          <div className="plant-cols">
            <div className="stack">
              {issueCards}
              {alive && (
                <section className="stack-tight" aria-label={strings.plantCare.title}>
                  <div className="section-h">
                    <h2>{strings.plantCare.title}</h2>
                  </div>
                  <CareTiles scope={careScope} />
                </section>
              )}
              {pl?.type === "site" && <WhereItSits p={p} systemId={pl.system_id} />}
              {pl?.type === "site" && species && <PlantReadings p={p} species={species} systemId={pl.system_id} />}
              {hasHarvests && <HarvestCard data={harvests.data!} endedAt={p.ended_at} compact />}
              {species && <CareTargets p={p} species={species} open={() => setSheet("targets")} />}
            </div>
            <HistoryCard plantId={p.id} events={events} onOpen={setEntry} />
          </div>
        </>
      ) : (
        <>
          <header className="hero">
            <PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} size={72} label={p.name} />
            <div className="hero-main">
              <h1 className="hero-title">{p.name}</h1>
              <div className="muted latin">
                {[p.species.latin ?? p.species.common, p.cultivar].filter(Boolean).join(" · ")}
              </div>
            </div>
          </header>
          <div className="chips">
            <span className="chip-pill">{strings.stages[stage] ?? stage}</span>
            <span className="chip-pill">{strings.plant.dayN(daysSince(p.acquired_at))}</span>
            <span className="chip-pill">{where}</span>
            {!alive && <Badge tone="plain">{strings.plants.endStatus[p.status as EndStatus]}</Badge>}
          </div>

          {issueCards}

          {alive && <CareTiles scope={careScope} only={primaryCare} />}
          <div className="tiles">
            {canHarvest && (
              <Tile
                icon="harvest"
                label={strings.plant.tiles.harvest}
                sub={total ? strings.plant.soFar(Math.round(total)) : undefined}
                onClick={() => setSheet("harvest")}
              />
            )}
            <Tile icon="note" label={strings.plant.tiles.note} onClick={() => setSheet("note")} />
            <Tile icon="photo" label={strings.plant.tiles.photo} onClick={() => setSheet("photo")} />
            <Tile icon="health" label={strings.plant.tiles.health} onClick={() => setSheet("health")} />
            {alive && (
              <Tile
                icon="stage"
                label={strings.plant.tiles.stage}
                sub={strings.stages[stage] ?? stage}
                onClick={() => setSheet("stage")}
              />
            )}
            {alive && <Tile icon="move" label={strings.plant.tiles.move} onClick={() => setSheet("move")} />}
            {alive && <Tile icon="more" label={strings.plant.tiles.more} onClick={() => setSheet("more")} />}
          </div>

          {pl?.type === "site" && <WhereItSits p={p} systemId={pl.system_id} />}
          {pl?.type === "site" && species && <PlantReadings p={p} species={species} systemId={pl.system_id} />}
          {hasHarvests && <HarvestCard data={harvests.data!} endedAt={p.ended_at} />}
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
        </>
      )}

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
        <MoreCare
          scope={careScope}
          onPick={(t) => {
            close();
            careLog.log(t);
          }}
        />
        <button type="button" className="button-soft" onClick={() => setSheet("details")}>
          {strings.plant.editDetails}
        </button>
        <button type="button" className="button-soft" onClick={() => setSheet("end")}>
          {strings.plant.end}
        </button>
      </Sheet>
      {careLog.sheet}
      <Sheet open={sheet === "details"} title={strings.plant.detailsTitle} sub={p.name} onClose={close}>
        {sheet === "details" && <DetailsForm p={p} onDone={close} />}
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
      <Sheet
        open={sheet === "targets"}
        title={strings.plant.editOverrides}
        sub={strings.stages[stage] ?? stage}
        onClose={close}
      >
        {species && <TargetsForm p={p} species={species} onDone={close} />}
      </Sheet>
      <Sheet open={treating !== null} title={strings.plant.treatment} sub={p.name} onClose={() => setTreating(null)}>
        {treating && <TreatmentForm plantId={p.id} issueId={treating} onDone={() => setTreating(null)} />}
      </Sheet>
      <Sheet
        open={archiveAsk !== null}
        title={archiveAsk ? strings.plant.archivePrompt(archiveAsk.name) : ""}
        onClose={() => setArchiveAsk(null)}
        closeLabel={strings.plant.keep}
      >
        {archiveAsk && <ArchivePrompt vessel={archiveAsk} onDone={() => setArchiveAsk(null)} />}
      </Sheet>
      <EntrySheet plantId={p.id} event={entry} onClose={() => setEntry(null)} />
    </section>
  );
}

function OpenIssue({
  plantId,
  issue,
  onTreat,
}: {
  plantId: string;
  issue: NonNullable<ReturnType<typeof useHealthIssues>["data"]>[number];
  onTreat: () => void;
}) {
  const resolve = useSingleFlight(useResolveIssue(plantId));
  const toast = useToast();
  return (
    <div className="alert-card">
      <b>{issue.name}</b>
      <span className="muted small">
        {[strings.plant.since(relTime(issue.started_at)), strings.plant.treatments(issue.treatments.length)].join(
          " · ",
        )}
      </span>
      <div className="alert-actions">
        <button type="button" className="button-soft" onClick={onTreat}>
          {strings.plant.treatment}
        </button>
        <button
          type="button"
          className="button-soft"
          disabled={resolve.isPending}
          onClick={() => resolve.mutate(issue.id, { onSuccess: () => toast.show(strings.plant.toasts.resolved) })}
        >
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
  if (s?.layout.type !== "grid" || p.placement?.type !== "site") return null;
  return (
    <section className="stack-tight">
      <div className="section-h">
        <h2>{strings.plant.whereItSits}</h2>
        <span className="muted small">{siteLabel(s.layout, p.placement.site_key)}</span>
      </div>
      <LidMap
        layout={s.layout}
        keys={s.sites.filter((x) => x.status === "active").map((x) => x.site_key)}
        occupants={occupantsBySite(plants.data, s.id, iconOf)}
        here={p.id}
        size="full"
      />
    </section>
  );
}

/** Phone tiles show the main care of the plant's home (UI design §6.3); the rest is under More. */
const PRIMARY_CARE: readonly CareKind[] = [
  "top_up",
  "reservoir_change",
  "reading",
  "water",
  "fertilize",
  "rotate",
  "change_water",
  "mist",
];
const primaryCare = (kind: CareKind, scope: Scope) => scope.type === "plant" || PRIMARY_CARE.includes(kind);
/** Kinds More… always offers, ruled or not (doses are logged here, design §5.7). */
const MORE_EXTRAS: Record<Scope["type"], readonly CareKind[]> = {
  system: ["ph_adjust", "ec_adjust", "flush", "clean", "check"],
  vessel: ["change_water", "mist", "check"],
  plant: ["prune", "wipe_leaves", "treat", "repot"],
};

/** More…: every care kind of the plant's scopes not on the tiles, no-reminder ones included. */
function MoreCare({
  scope,
  onPick,
}: {
  scope: Scope;
  onPick: (t: { scope: Scope; place: string; kind: CareKind; text?: string | null }) => void;
}) {
  const status = useCareStatus(scope);
  const today = useToday();
  return (
    <div className="care-more">
      {(status.data ?? []).map((g) => {
        const shown = new Set(g.kinds.map((k) => `${k.kind}:${k.text ?? ""}`));
        const items = [
          ...g.kinds
            .filter((k) => !primaryCare(k.kind, g.scope))
            .map((k) => ({ kind: k.kind, text: k.text, sub: careSub(k, today) })),
          ...MORE_EXTRAS[g.scope.type]
            .filter((kind) => !shown.has(`${kind}:`))
            .map((kind) => ({ kind, text: null as string | null, sub: "" })),
        ];
        if (!items.length) return null;
        return (
          <div key={`${g.scope.type}:${g.scope.id}`} className="care-more">
            <div className="care-more-h muted small">{g.scope.name}</div>
            {items.map((it) => (
              <button
                key={`${it.kind}:${it.text ?? ""}`}
                type="button"
                className="kit-row"
                onClick={() => onPick({ scope: g.scope, place: g.scope.name, kind: it.kind, text: it.text })}
              >
                <Icon name={CARE_ICON[it.kind]} size={20} />
                <span className="kit-row-main">
                  <span className="kit-row-title">{kindLabel(it.kind, it.text)}</span>
                  {it.sub && <span className="kit-row-sub">{it.sub}</span>}
                </span>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Readings of the plant's system against this plant's stage targets (hydro only). */
function PlantReadings({ p, species, systemId }: { p: PlantView; species: SpeciesView; systemId: string }) {
  const system = useSystem(systemId);
  if (!system.data || system.data.type === "soil_pot") return null;
  const profile = effectiveProfile(species, p.stage.stage, p.care_overrides);
  return (
    <ReadingsCard
      scope={{ type: "system", id: systemId }}
      place={system.data.name}
      targets={{ ph: profile.ph, ec: profile.ec, water_c: profile.water_c }}
    />
  );
}

type HarvestData = NonNullable<ReturnType<typeof useHarvests>["data"]>;

/** Totals shown on the harvest card and, on wide screens, as the hero's stat tiles. */
function harvestNumbers(data: HarvestData, endedAt: string | null) {
  const s = data.stats;
  const first = data.harvests.reduce<string | null>((a, h) => (a === null || h.time < a ? h.time : a), null);
  const weeks = harvestWeeks(first, endedAt ?? new Date().toISOString());
  return {
    total: s.total_weight_g,
    perWeek: s.total_weight_g / weeks,
    best: Math.max(0, ...s.per_week.map((w) => w.weight_g)),
    biggest: s.biggest_fruit_g,
  };
}

const g = (v: number) => `${Math.round(v)} g`;

function HeroStats({ data, endedAt }: { data: HarvestData; endedAt: string | null }) {
  const n = harvestNumbers(data, endedAt);
  const tiles: [number | null, string][] = [
    [n.total, strings.plant.harvested],
    [n.perWeek, strings.plant.perWeekCap],
    [n.best, strings.plant.bestWeekCap],
    [n.biggest, strings.plant.biggestCap],
  ];
  return (
    <div className="stat-tiles">
      {tiles
        .filter(([v]) => v !== null)
        .map(([v, label]) => (
          <div key={label} className="stat-tile">
            <b>
              <CountUp value={Math.round(v!)} format={g} />
            </b>
            <span>{label}</span>
          </div>
        ))}
    </div>
  );
}

/** Grams per week for the last 8 weeks, empty weeks included (UI design §11.1). */
function HarvestBars({ data, endedAt }: { data: HarvestData; endedAt: string | null }) {
  const weeks = lastWeeks(data.stats.per_week, endedAt ? new Date(endedAt) : new Date(), 8);
  const max = Math.max(...weeks.map((w) => w.weight_g));
  return (
    <div className="bars">
      <div className="bars-plot" role="img" aria-label={strings.plant.barsAria(Math.round(max))}>
        {weeks.map((w) => (
          <div key={w.week} className="bars-col">
            <span className="bars-g tabular">{w.weight_g ? Math.round(w.weight_g) : ""}</span>
            <span
              className={w.weight_g === max && max > 0 ? "bars-bar bars-best" : "bars-bar"}
              style={{ height: max ? Math.max(3, (w.weight_g / max) * 110) : 3 }}
            />
          </div>
        ))}
      </div>
      <div className="bars-labels" aria-hidden="true">
        {weeks.map((w) => (
          <span key={w.week}>{w.label}</span>
        ))}
      </div>
    </div>
  );
}

function HarvestCard({
  data,
  endedAt,
  compact = false,
}: {
  data: HarvestData;
  endedAt: string | null;
  compact?: boolean;
}) {
  const s = data.stats;
  const n = harvestNumbers(data, endedAt);
  const newRecord = data.harvests.some((h) => h.record && relTime(h.time) === "today");
  return (
    <section className={compact ? "kit-card card-section stack-tight" : "stack-tight"}>
      <div className="section-h">
        <h2>{strings.plant.harvests}</h2>
        {compact && <span className="muted small">{strings.plant.lastWeeks}</span>}
      </div>
      <HarvestBars data={data} endedAt={endedAt} />
      <Card pad className={compact ? "card-flat" : ""}>
        {!compact && (
          <div className="stat-row">
            <Stat value={g(n.total)} label={strings.plant.total} />
            <Stat value={g(n.perWeek)} label={strings.plant.perWeek} />
            <Stat value={g(n.best)} label={strings.plant.bestWeek} />
          </div>
        )}
        {s.biggest_fruit_g !== null && (
          <div className={compact ? "stat-row" : "stat-row records"}>
            <Stat
              value={g(s.biggest_fruit_g)}
              label={strings.plant.biggest}
              extra={newRecord ? <Badge tone="ok">{strings.plant.newBadge}</Badge> : null}
            />
            <Stat value={g(s.smallest_fruit_g ?? 0)} label={strings.plant.smallest} />
            <Stat
              value={g(s.average_fruit_g ?? 0)}
              label={strings.plant.averageOf(data.harvests.reduce((a, h) => a + (h.fruits_g?.length ?? 0), 0))}
            />
          </div>
        )}
      </Card>
    </section>
  );
}

const HISTORY_CHIPS: Filter[] = ["all", "care", "harvest", "health", "notes"];

/** Wide screens: the history beside the page, with filter chips and the last 8 entries. */
function HistoryCard({
  plantId,
  events,
  onOpen,
}: {
  plantId: string;
  events: TimelineEvent[];
  onOpen: (e: TimelineEvent) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = events.filter(FILTERS[filter]);
  return (
    <section className="kit-card card-section history-card" aria-label={strings.plant.history}>
      <div className="section-h">
        <h2>{strings.plant.history}</h2>
        {events.length > 8 && <Link to={`/plants/${plantId}/history`}>{strings.plant.seeAll(events.length)}</Link>}
      </div>
      <div className="filter-chips" role="group" aria-label={strings.history.title}>
        {HISTORY_CHIPS.map((f) => (
          <button
            key={f}
            type="button"
            className="chip-button"
            aria-pressed={f === filter}
            onClick={() => setFilter(f)}
          >
            {strings.history.filters[f]}
          </button>
        ))}
      </div>
      <TimelineList events={shown.slice(0, 8)} onOpen={onOpen} />
    </section>
  );
}

function Action({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className="button-outline" onClick={onClick}>
      <Icon name={icon} size={18} />
      {label}
    </button>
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
  const [d, setD] = useState(
    () =>
      Object.fromEntries(METRICS.map((m) => [m, [str(current[m]?.[0]), str(current[m]?.[1])]])) as Record<
        (typeof METRICS)[number],
        [string, string]
      >,
  );
  const save = () => {
    const prof: Profile = { ...(p.care_overrides[stage] ?? {}) };
    for (const m of METRICS) {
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
      {METRICS.map((m) => (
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
        <Segmented
          label={strings.plant.healthSeverity}
          value={severity}
          onChange={setSeverity}
          options={HEALTH_SEVERITIES.map((s) => ({ value: s, label: strings.severities[s] }))}
        />
      </div>
      <Failed error={add.error} />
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
        onClick={() =>
          add.mutate(
            { issueId, what: what.trim() },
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
    </>
  );
}

const currentTarget = (p: PlantView): PlacementTarget | null =>
  !p.placement
    ? null
    : p.placement.type === "site"
      ? { type: "site", id: p.placement.site_id }
      : { type: "vessel", id: p.placement.vessel_id };

/** Move dialog/sheet with the three-step picker (UI design §11.7). */
function MoveSheet({
  p,
  onClose,
  onDone,
}: {
  p: PlantView;
  onClose: () => void;
  onDone: (emptied: { id: string; name: string } | null) => void;
}) {
  const wide = useWide();
  const move = useSingleFlight(useMovePlant(p.id));
  const toast = useToast();
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new placement changes the target
  const current = useMemo(() => currentTarget(p), [p.placement]);
  const [target, setTarget] = useState<PlacementTarget | null>(current);
  const rooms = usePickerRooms(current);
  const same = (target?.type ?? null) === (current?.type ?? null) && (target?.id ?? null) === (current?.id ?? null);
  const at = rooms ? locate(rooms, target) : null;
  const short = target === null ? strings.picker.takeOut : (at?.spot?.label ?? at?.container.name ?? "");
  const submit = () =>
    move.mutate(target, {
      onSuccess: (r) => {
        toast.show(strings.plant.toasts.moved);
        onDone(r.emptied_vessel);
      },
    });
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
    <Sheet
      open
      title={strings.plant.moveTitleOf(p.name)}
      sub={rooms ? strings.plant.nowIn(placeLabel(rooms, current)) : undefined}
      onClose={onClose}
      size="wide"
      footer={footer}
    >
      <SpotPicker value={target} current={current} onChange={setTarget} />
    </Sheet>
  );
}

/** Name, species and cultivar. Only species that have the plant's current stage are offered. */
function DetailsForm({ p, onDone }: { p: PlantView; onDone: () => void }) {
  const patch = usePatchPlant(p.id);
  const list = useSpeciesList();
  const toast = useToast();
  const species = (list.data ?? []).filter((s) => s.id === p.species.id || s.stages.includes(p.stage.stage));
  return (
    <SaveForm
      initial={{ name: p.name, speciesId: p.species.id, cultivar: p.cultivar ?? "" }}
      canSubmit={(d) => !!d.name.trim()}
      onSave={(d) =>
        patch.mutateAsync({
          ...(d.name.trim() !== p.name && { name: d.name.trim() }),
          ...(d.speciesId !== p.species.id && { species_id: d.speciesId }),
          ...(d.cultivar.trim() !== (p.cultivar ?? "") && { cultivar: d.cultivar.trim() || null }),
        })
      }
      onSaved={() => {
        toast.show(strings.plant.toasts.details);
        onDone();
      }}
      render={(d, set) => (
        <>
          <TextField label={strings.plants.name} value={d.name} onChange={(name) => set({ ...d, name })} />
          <SelectField
            label={strings.plants.species}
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
        </>
      )}
    />
  );
}

function EndForm({
  plantId,
  onDone,
}: {
  plantId: string;
  onDone: (emptied: { id: string; name: string } | null) => void;
}) {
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
        onClick={() =>
          end.mutate(
            { status, ...(reason.trim() ? { reason: reason.trim() } : {}) },
            {
              onSuccess: (r) => {
                toast.show(strings.plant.toasts.ended);
                onDone(r.emptied_vessel);
              },
            },
          )
        }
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
    </>
  );
}
