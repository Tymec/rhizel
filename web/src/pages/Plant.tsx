import { type EndStatus, type PlantView, relTime, type TimelineEvent } from "@rhizel/shared";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useHarvests, useHealthIssues, usePlant, useTimeline } from "../api/plantQueries";
import { type SpeciesView, useLocations, usePlants, useSpecies, useSpeciesIcons, useSystem } from "../api/queries";
import { ThingCameras } from "../components/cameras/ThingCameras";
import { useCareLogger } from "../components/care/CareTiles";
import { shortDay, useDaysSince } from "../components/care/careWords";
import { MoneyCard } from "../components/costs/MoneyCard";
import { ValueChips } from "../components/external/ValueChips";
import { Fold } from "../components/Fold";
import { AffectsCard } from "../components/gear/AffectsCard";
import { GearRow, shownGear } from "../components/gear/GearRow";
import { GuidesRow } from "../components/guides/GuidesRow";
import { HarvestSheet } from "../components/HarvestSheet";
import { Icon, type IconName, PlantGlyph } from "../components/icons";
import { Badge, Card, Row, TopBar } from "../components/kit";
import { useLogLight } from "../components/light/useLogLight";
import { PhotoSheet } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { photosOfTimeline } from "../components/photos/PhotoViewerSheet";
import { loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { Tile } from "../components/Tile";
import { graduatedFrom, TimelineList } from "../components/Timeline";
import { useToast } from "../components/Toast";
import { useExtras } from "../extras";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { EntrySheet } from "./History";
import { BringBackForm } from "./plant/BringBack";
import {
  CareTargets,
  DrySuggestion,
  HistoryCard,
  OpenIssue,
  PlantMoreCare,
  PlantReadings,
  SoilMoistureCard,
  WhereItSits,
  WherePlace,
} from "./plant/cards";
import { ComingUp, FocusCard } from "./plant/FocusCard";
import {
  ArchivePrompt,
  DetailsForm,
  EndForm,
  HealthForm,
  IssueEditForm,
  NoteForm,
  PutBackForm,
  StageForm,
  TargetsForm,
  TreatmentForm,
} from "./plant/forms";
import { HarvestCard, HeroStats } from "./plant/harvest";
import { LooksForm, newestScore, scoreOf } from "./plant/looks";
import { MoveSheet } from "./plant/MoveSheet";
import { Lineage, ModifierChips, MoreModifiers, SettlingSheet } from "./plant/modifiers";

const NO_HARVEST: readonly string[] = ["germinating", "rooting", "seedling"];
const HARVEST_STAGES: readonly string[] = ["flowering", "fruiting"];
const S = strings.plantFocus;

type SheetName =
  | "harvest"
  | "note"
  | "photo"
  | "health"
  | "looks"
  | "stage"
  | "move"
  | "more"
  | "menu"
  | "details"
  | "end"
  | "bringBack"
  | "putBack"
  | "targets"
  | "settling";

export function Plant() {
  const { id = "" } = useParams();
  const plant = usePlant(id);
  const species = useSpecies(plant.data?.species.id ?? "");
  if (!plant.data)
    return plant.error ? <p className="page muted">{loadErrorText(plant.error)}</p> : <Skeleton kind="page" />;
  return <PlantPage p={plant.data} species={species.data} />;
}

function PlantPage({ p, species }: { p: PlantView; species?: SpeciesView }) {
  const daysSince = useDaysSince();
  const iconOf = useSpeciesIcons();
  const timeline = useTimeline(p.id);
  const harvests = useHarvests(p.id);
  const issues = useHealthIssues(p.id);
  const toast = useToast();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [treating, setTreating] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [archiveAsk, setArchiveAsk] = useState<{ id: string; name: string } | null>(null);
  // The vessel ending emptied: no longer empty once Undo puts the plant back.
  const [endEmptied, setEndEmptied] = useState<{ id: string; name: string } | null>(null);
  const [entry, setEntry] = useState<TimelineEvent | null>(null);
  const navigate = useNavigate();
  const openEntry = (e: TimelineEvent) => {
    const batch = graduatedFrom(e);
    if (batch) void navigate(`/batches/${batch}`);
    else setEntry(e);
  };
  const alive = p.status === "alive";
  const emptied = archiveAsk ?? (alive ? null : endEmptied);
  const archiveAnswered = () => {
    setArchiveAsk(null);
    setEndEmptied(null);
  };
  const stage = p.stage.stage;
  const close = () => setSheet(null);
  const pl = p.placement;
  const where = !pl ? strings.plants.notPlaced : pl.type === "vessel" ? pl.vessel_name : pl.system_name;
  const total = harvests.data?.stats.total_weight_g ?? 0;
  const events = timeline.data ?? [];
  const looks = newestScore(events);
  const looksShort = looks && strings.looks.short(scoreOf(looks));
  const latestPhoto = events.find((e) => e.kind === "photo") ?? null;
  const openPhoto = (img: React.ReactNode) =>
    latestPhoto ? (
      <button
        type="button"
        className="photo-open"
        aria-label={strings.photo.viewerTitle}
        onClick={() => setEntry(latestPhoto)}
      >
        {img}
      </button>
    ) : (
      img
    );
  const photoStrip = (
    <>
      <ThingCameras type="plant" id={p.id} />
      <PhotoStrip photos={photosOfTimeline(timeline.data)} ownerName={p.name} gallery={`plant=${p.id}`} hideWhenEmpty />
    </>
  );
  const wide = useWide();
  const { costs } = useExtras();
  const careScope = useMemo(() => ({ type: "plant" as const, id: p.id }), [p.id]);
  const careLog = useCareLogger();
  const lightLog = useLogLight();
  const moneyCard = <MoneyCard variant="plant" scope={{ type: "plant", id: p.id }} species={{ id: p.species.id }} />;

  const openIssues = issues.data?.filter((i) => !i.resolved_at) ?? [];
  const hasHarvests = !!harvests.data && harvests.data.stats.harvests > 0;
  const display = p.tracking === "display";
  const canHarvest = !NO_HARVEST.includes(stage) && !display && species?.harvest !== false;
  const issueCards = (
    <>
      <DrySuggestion p={p} />
      {openIssues.map((i) => (
        <OpenIssue
          key={i.id}
          plantId={p.id}
          issue={i}
          onTreat={() => setTreating(i.id)}
          onEdit={() => setEditing(i.id)}
        />
      ))}
    </>
  );
  const whereBlock =
    pl?.type === "site" ? (
      <>
        <WhereItSits p={p} systemId={pl.system_id} />
        <WherePlace p={p} onMove={() => setSheet("move")} />
      </>
    ) : (
      alive && pl && <WherePlace p={p} onMove={() => setSheet("move")} />
    );
  const affectsCard = alive && (
    <AffectsCard type="plant" id={p.id} name={p.name} locationId={pl?.location_id} canAdd={false} />
  );
  const placeLink = !pl ? null : pl.type === "vessel" ? `/vessels/${pl.vessel_id}` : `/systems/${pl.system_id}`;

  const room = useLocations().data?.find((r) => r.id === pl?.location_id)?.name;
  const home = useSystem(pl?.type === "site" ? pl.system_id : "");
  // A pot with one plant is named after the plant in toasts and sheets; the pot is secondary.
  const sharing = usePlants(home.data ? { system_id: home.data.id } : {}, Boolean(home.data));
  const aloneInPot = (sharing.data ?? []).filter((x) => x.status === "alive").length === 1;
  const logCare: typeof careLog.log = (t) =>
    careLog.log(t.scope.type === "system" && aloneInPot ? { ...t, place: p.name } : t);
  // The kind of plant leads the line unless the name already says it ("Basil", "Habanero 1").
  const kind = p.name.toLowerCase().includes(p.species.common.toLowerCase()) ? null : p.species.common;
  const heroSub = [kind, p.cultivar, room, S.day(daysSince(p.acquired_at))].filter(Boolean).join(" · ");
  // Everything reaching it, whole-room equipment included; a tap goes to "What affects it".
  const gearLine = alive && shownGear(p, "page").length > 0 && (
    <div className="page-head-badges">
      <GearRow thing={p} scope="page" opens />
    </div>
  );
  const harvestHere = canHarvest && (hasHarvests || HARVEST_STAGES.includes(stage));
  const menu = (
    <button type="button" className="icon-button" aria-label={S.menu} onClick={() => setSheet("menu")}>
      <Icon name="more" />
    </button>
  );
  const chips = (
    <div className="chips">
      {placeLink ? (
        <Link to={placeLink} className="chip-pill chip-link">
          {where}
        </Link>
      ) : (
        <span className="chip-pill">{where}</span>
      )}
      {wide &&
        openIssues.map((i) => (
          <span key={i.id} className="chip-pill chip-warn">
            {strings.plant.issueChip(i.name, i.treatments.length > 0)}
          </span>
        ))}
      {!alive && <Badge tone="plain">{strings.plants.endStatus[p.status as EndStatus]}</Badge>}
      {alive && <ModifierChips p={p} onSettling={() => setSheet("settling")} />}
      <ValueChips type="plant" id={p.id} name={p.name} />
    </div>
  );
  const endedLine = !alive && p.ended_at && (
    <p className="muted small">
      {[
        strings.plant.endedOn(strings.plants.endStatus[p.status as EndStatus], shortDay(p.ended_at.slice(0, 10))),
        p.end_reason,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
  const readings = p.soil_moisture ? (
    <SoilMoistureCard p={p} />
  ) : (
    pl?.type === "site" && species && <PlantReadings p={p} species={species} systemId={pl.system_id} />
  );
  const comingUp = alive && <ComingUp scope={careScope} log={logCare} />;
  const hasStage = alive && !display;
  const aboutRows = (
    <Card>
      <Row
        title={p.species.common}
        sub={S.species}
        side={p.species.latin && <span className="muted small">{p.species.latin}</span>}
      />
      {hasStage && (
        <Row
          title={strings.stages[stage] ?? stage}
          sub={strings.plants.stage}
          side={<span className="plant-row-change">{S.change}</span>}
          onClick={() => setSheet("stage")}
        />
      )}
      {timeline.data && (looks || alive) && (
        <Row
          title={looks ? `${looksShort} · ${strings.looks.ago(relTime(looks.time))}` : strings.looks.notYet}
          sub={strings.looks.title}
          side={alive && <span className="plant-row-change">{looks ? S.change : strings.looks.log}</span>}
          onClick={alive ? () => setSheet("looks") : undefined}
        />
      )}
    </Card>
  );
  // pH, EC and water temperature: a soil pot has no water to hold them, only a dry level (with a moisture probe).
  const soil = home.data?.type === "soil_pot";
  const targets = species && (pl?.type !== "site" || home.data) && (!soil || p.dry_level) && (
    <CareTargets p={p} species={species} open={() => setSheet("targets")} soil={soil} />
  );
  const history = (
    <section className="stack-tight" aria-label={strings.plant.history}>
      <div className="section-h">
        <h2>{strings.plant.history}</h2>
        {events.length > 5 && <Link to={`/plants/${p.id}/history`}>{strings.plant.seeAll(events.length)}</Link>}
      </div>
      <Card pad>
        <TimelineList events={events.slice(0, 5)} onOpen={openEntry} plant />
      </Card>
    </section>
  );

  const guides = <GuidesRow type="plant" id={p.id} name={p.name} />;
  return (
    <section className={wide ? "page stack plant-wide" : "page stack"}>
      <TopBar backTo="/plants" backLabel={strings.pages.plants} title={p.name} menu={menu} />
      {wide ? (
        <>
          <header className="plant-hero">
            <div className="plant-pic">
              {p.photo_thumb ? (
                openPhoto(<img src={p.photo_thumb} alt={p.name} />)
              ) : (
                <PlantGlyph name={iconOf(p.species.id)} size={120} />
              )}
            </div>
            <div className="plant-hero-main">
              <div>
                <h1 className="plant-name">{p.name}</h1>
                <div className="muted latin">{heroSub}</div>
                {gearLine}
                <Lineage p={p} />
              </div>
              {chips}
              {hasHarvests && <HeroStats data={harvests.data!} endedAt={p.ended_at} />}
              {alive && <FocusCard scope={careScope} log={logCare} inline />}
              <div className="plant-actions">
                {harvestHere && (
                  <Action icon="harvest" label={strings.plant.tiles.harvest} onClick={() => setSheet("harvest")} />
                )}
                <Action icon="note" label={strings.plant.tiles.note} onClick={() => setSheet("note")} />
                <Action icon="photo" label={strings.plant.tiles.photo} onClick={() => setSheet("photo")} />
                {alive && <Action icon="more" label={S.moreCare} onClick={() => setSheet("more")} />}
                {!alive && (
                  <Action icon="back" label={strings.plant.bringBack.action} onClick={() => setSheet("bringBack")} />
                )}
              </div>
              {endedLine}
            </div>
          </header>
          {issueCards}
          <div className="plant-cols">
            <div className="stack">
              {readings}
              {comingUp}
              {hasHarvests && (
                <HarvestCard
                  data={harvests.data!}
                  endedAt={p.ended_at}
                  plantId={p.id}
                  species={p.species}
                  compact
                  values={false}
                />
              )}
              {whereBlock}
              {affectsCard}
              <Fold className="fold-flat" label={S.aboutPlant} meta={S.aboutSub({ stage: hasStage, costs: false })}>
                <div className="stack">
                  {aboutRows}
                  {targets}
                </div>
              </Fold>
              {guides}
            </div>
            <div className="stack">
              {moneyCard}
              {photoStrip}
              <HistoryCard plantId={p.id} events={events} onOpen={openEntry} />
            </div>
          </div>
        </>
      ) : (
        <>
          <header className="hero">
            {p.photo_thumb ? (
              openPhoto(<PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} size={72} label={p.name} />)
            ) : (
              <PlantIcon icon={iconOf(p.species.id)} photoUrl={null} size={72} label={p.name} />
            )}
            <div className="hero-main">
              <h1 className="hero-title">{p.name}</h1>
              <div className="muted latin">{heroSub}</div>
              {gearLine}
              <Lineage p={p} />
            </div>
          </header>
          {chips}
          {!alive && (
            <>
              {endedLine}
              <button type="button" className="button-outline" onClick={() => setSheet("bringBack")}>
                <Icon name="back" size={18} />
                {strings.plant.bringBack.action}
              </button>
            </>
          )}

          {issueCards}

          {alive && <FocusCard scope={careScope} log={logCare} />}
          <div className={alive ? "tiles tiles-3" : "tiles"}>
            <Tile icon="note" label={strings.plant.tiles.note} onClick={() => setSheet("note")} />
            <Tile icon="photo" label={strings.plant.tiles.photo} onClick={() => setSheet("photo")} />
            {alive && <Tile icon="more" label={S.moreCare} onClick={() => setSheet("more")} />}
          </div>
          {comingUp}
          {readings}
          {hasHarvests && <HarvestCard data={harvests.data!} endedAt={p.ended_at} plantId={p.id} species={p.species} />}
          {photoStrip}
          {history}
          <Fold className="fold-flat" label={S.aboutPlant} meta={S.aboutSub({ stage: hasStage, costs })}>
            <div className="stack">
              {aboutRows}
              {targets}
              {moneyCard}
              {whereBlock}
              {affectsCard}
            </div>
          </Fold>
          {guides}
        </>
      )}

      <HarvestSheet open={sheet === "harvest"} plantId={p.id} plantName={p.name} onClose={close} />
      <Sheet open={sheet === "note"} title={strings.plant.noteTitle} sub={p.name} onClose={close}>
        <NoteForm owner={p.id} onDone={close} />
      </Sheet>
      <PhotoSheet
        open={sheet === "photo"}
        sub={p.name}
        ownerType="plant"
        ownerId={p.id}
        onClose={close}
        onDone={() => {
          close();
          toast.show(strings.plant.toasts.photo);
        }}
      />
      <Sheet open={sheet === "health"} title={strings.plant.healthTitle} sub={p.name} onClose={close}>
        <HealthForm plantId={p.id} onDone={close} />
      </Sheet>
      <Sheet open={sheet === "looks"} title={strings.looks.title} sub={p.name} onClose={close}>
        <LooksForm plantId={p.id} onDone={close} />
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
      <Sheet open={sheet === "menu"} title={p.name} closeLabel={strings.actions.close} onClose={close}>
        <div className="kit-card">
          {alive && <MoreModifiers p={p} onDone={close} />}
          <Row title={strings.plant.editDetails} chevron onClick={() => setSheet("details")} />
          {alive && <Row title={strings.plant.tiles.move} chevron onClick={() => setSheet("move")} />}
          {alive && p.origin_batch_id && (
            <Row title={strings.plant.putBack} chevron onClick={() => setSheet("putBack")} />
          )}
          {alive ? (
            <Row title={strings.plant.end} chevron danger onClick={() => setSheet("end")} />
          ) : (
            <Row title={strings.plant.bringBack.action} chevron onClick={() => setSheet("bringBack")} />
          )}
        </div>
      </Sheet>
      <Sheet
        open={sheet === "more"}
        title={p.name}
        sub={S.whatDidYouDo}
        closeLabel={strings.actions.close}
        onClose={close}
      >
        <PlantMoreCare
          scope={careScope}
          soil={soil}
          onPick={(t) => {
            close();
            logCare(t);
          }}
        >
          <section className="stack-tight" aria-label={S.thePlant}>
            <div className="care-more-h muted small">{S.thePlant}</div>
            <div className="tiles">
              {canHarvest && (
                <Tile
                  icon="harvest"
                  label={strings.plant.tiles.harvest}
                  sub={total ? strings.plant.soFar(Math.round(total)) : undefined}
                  onClick={() => setSheet("harvest")}
                />
              )}
              <Tile icon="health" label={S.healthProblem} onClick={() => setSheet("health")} />
              {!display && (
                <Tile
                  icon="stage"
                  label={S.newStage}
                  sub={strings.stages[stage] ?? stage}
                  onClick={() => setSheet("stage")}
                />
              )}
              <Tile
                icon="eye"
                label={strings.looks.title}
                sub={looks ? `${looksShort} · ${relTime(looks.time)}` : undefined}
                onClick={() => setSheet("looks")}
              />
            </div>
          </section>
          <Card>
            <Row
              title={strings.light.log}
              onClick={() => {
                close();
                lightLog.log({
                  thing: { type: "plant", id: p.id, name: p.name },
                  area: pl?.area_id && pl.area_name ? { id: pl.area_id, name: pl.area_name } : null,
                });
              }}
              chevron
            />
          </Card>
        </PlantMoreCare>
      </Sheet>
      <Sheet open={sheet === "putBack"} title={strings.plant.putBack} sub={p.name} onClose={close}>
        {sheet === "putBack" && <PutBackForm p={p} />}
      </Sheet>
      {careLog.sheet}
      {lightLog.sheet}
      <Sheet open={sheet === "details"} title={strings.plant.detailsTitle} sub={p.name} onClose={close}>
        {sheet === "details" && <DetailsForm p={p} onDone={close} />}
      </Sheet>
      <Sheet open={sheet === "end"} title={strings.plant.endTitle} sub={p.name} onClose={close}>
        <EndForm
          plantId={p.id}
          onDone={(emptied) => {
            close();
            setEndEmptied(emptied);
          }}
        />
      </Sheet>
      <Sheet open={sheet === "bringBack"} title={strings.plant.bringBack.title} sub={p.name} onClose={close}>
        {sheet === "bringBack" && <BringBackForm p={p} onDone={(pick) => setSheet(pick ? "move" : null)} />}
      </Sheet>
      <Sheet
        open={sheet === "targets"}
        title={strings.plant.editOverrides}
        sub={strings.stages[stage] ?? stage}
        onClose={close}
      >
        {species && <TargetsForm p={p} species={species} soil={soil} onDone={close} />}
      </Sheet>
      <Sheet open={treating !== null} title={strings.plant.treatment} sub={p.name} onClose={() => setTreating(null)}>
        {treating && <TreatmentForm plantId={p.id} issueId={treating} onDone={() => setTreating(null)} />}
      </Sheet>
      <Sheet
        open={emptied !== null}
        title={emptied ? strings.plant.archivePrompt(emptied.name) : ""}
        onClose={archiveAnswered}
        closeLabel={strings.plant.keep}
      >
        {emptied && <ArchivePrompt vessel={emptied} onDone={archiveAnswered} />}
      </Sheet>
      <SettlingSheet p={p} open={sheet === "settling"} onClose={close} />
      <Sheet open={editing !== null} title={strings.issueEdit.title} sub={p.name} onClose={() => setEditing(null)}>
        {editing && openIssues.find((i) => i.id === editing) && (
          <IssueEditForm
            plantId={p.id}
            issue={openIssues.find((i) => i.id === editing)!}
            onDone={() => setEditing(null)}
          />
        )}
      </Sheet>
      <EntrySheet owner={p.id} event={entry} onClose={() => setEntry(null)} />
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
