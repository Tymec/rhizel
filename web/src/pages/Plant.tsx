import type { EndStatus, PlantView, TimelineEvent } from "@rhizel/shared";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useScopeMoney } from "../api/costQueries";
import { useHarvests, useHealthIssues, usePlant, useTimeline } from "../api/plantQueries";
import { type SpeciesView, useSpecies, useSpeciesIcons } from "../api/queries";
import { CareTiles, useCareLogger } from "../components/care/CareTiles";
import { useDaysSince } from "../components/care/careWords";
import { MoneyCard } from "../components/costs/MoneyCard";
import { HarvestSheet } from "../components/HarvestSheet";
import { Icon, type IconName, PlantGlyph } from "../components/icons";
import { Badge, Card, TopBar } from "../components/kit";
import { PhotoSheet } from "../components/PhotoInput";
import { PlantIcon } from "../components/PlantIcon";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { Tile } from "../components/Tile";
import { TimelineList } from "../components/Timeline";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { EntrySheet } from "./History";
import { CareTargets, HistoryCard, MoreCare, OpenIssue, PlantReadings, primaryCare, WhereItSits } from "./plant/cards";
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
import { MoveSheet } from "./plant/MoveSheet";
import { Lineage, ModifierChips, MoreModifiers, SettlingSheet } from "./plant/modifiers";

const NO_HARVEST: readonly string[] = ["germinating", "rooting", "seedling"];

type SheetName =
  | "harvest"
  | "note"
  | "photo"
  | "health"
  | "stage"
  | "move"
  | "more"
  | "details"
  | "end"
  | "putBack"
  | "targets"
  | "settling";

export function Plant() {
  const { id = "" } = useParams();
  const plant = usePlant(id);
  const species = useSpecies(plant.data?.species.id ?? "");
  if (!plant.data)
    return plant.error ? <p className="page muted">{errorText(plant.error)}</p> : <Skeleton kind="page" />;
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
  const [entry, setEntry] = useState<TimelineEvent | null>(null);
  const alive = p.status === "alive";
  const stage = p.stage.stage;
  const close = () => setSheet(null);
  const pl = p.placement;
  const where = !pl ? strings.plants.notPlaced : pl.type === "vessel" ? pl.vessel_name : pl.system_name;
  const total = harvests.data?.stats.total_weight_g ?? 0;
  const events = timeline.data ?? [];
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
  const wide = useWide();
  const careScope = useMemo(() => ({ type: "plant" as const, id: p.id }), [p.id]);
  const careLog = useCareLogger();
  const money = useScopeMoney({ type: "plant", id: p.id });
  const hasMoney = Boolean(money.data && (money.data.lifetime_minor > 0 || money.data.gave_back_minor > 0));
  const moneyCard = <MoneyCard variant="plant" scope={{ type: "plant", id: p.id }} species={{ id: p.species.id }} />;

  const openIssues = issues.data?.filter((i) => !i.resolved_at) ?? [];
  const hasHarvests = !!harvests.data && harvests.data.stats.harvests > 0;
  const display = p.tracking === "display";
  const canHarvest = !NO_HARVEST.includes(stage) && !display;
  const issueCards = openIssues.map((i) => (
    <OpenIssue key={i.id} plantId={p.id} issue={i} onTreat={() => setTreating(i.id)} onEdit={() => setEditing(i.id)} />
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
                openPhoto(<img src={p.photo_thumb} alt={p.name} />)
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
                <Lineage p={p} />
              </div>
              <div className="chips">
                {!display && (
                  <span className="chip-pill chip-soft">
                    {strings.plant.stageDay(strings.stages[stage] ?? stage, daysSince(p.acquired_at))}
                  </span>
                )}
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
                {alive && <ModifierChips p={p} onSettling={() => setSheet("settling")} />}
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
                <Action icon="health" label={strings.plant.tiles.health} onClick={() => setSheet("health")} />
                {alive && !display && (
                  <Action icon="stage" label={strings.plant.tiles.stage} onClick={() => setSheet("stage")} />
                )}
                {alive && <Action icon="move" label={strings.plant.tiles.move} onClick={() => setSheet("move")} />}
                {alive && <Action icon="more" label={strings.plant.tiles.more} onClick={() => setSheet("more")} />}
              </div>
            </div>
          </header>
          {issueCards}
          {hasMoney && (alive || pl?.type === "site") ? (
            <div className="stack">
              <div className="plant-cols plant-top">
                <div className="stack">
                  {alive && (
                    <section className="stack-tight" aria-label={strings.plantCare.title}>
                      <div className="section-h">
                        <h2>{strings.plantCare.title}</h2>
                      </div>
                      <CareTiles scope={careScope} />
                    </section>
                  )}
                  {pl?.type === "site" && <WhereItSits p={p} systemId={pl.system_id} />}
                </div>
                {moneyCard}
              </div>
              <div className="plant-cols">
                <div className="stack">
                  {pl?.type === "site" && species && <PlantReadings p={p} species={species} systemId={pl.system_id} />}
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
                  {species && <CareTargets p={p} species={species} open={() => setSheet("targets")} />}
                </div>
                <div className="stack">
                  <HistoryCard plantId={p.id} events={events} onOpen={setEntry} />
                </div>
              </div>
            </div>
          ) : (
            <div className="plant-cols">
              <div className="stack">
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
                {species && <CareTargets p={p} species={species} open={() => setSheet("targets")} />}
              </div>
              <div className="stack">
                {moneyCard}
                <HistoryCard plantId={p.id} events={events} onOpen={setEntry} />
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <header className="hero">
            {openPhoto(<PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} size={72} label={p.name} />)}
            <div className="hero-main">
              <h1 className="hero-title">{p.name}</h1>
              <div className="muted latin">
                {[p.species.latin ?? p.species.common, p.cultivar].filter(Boolean).join(" · ")}
              </div>
              <Lineage p={p} />
            </div>
          </header>
          <div className="chips">
            {!display && <span className="chip-pill chip-soft">{strings.stages[stage] ?? stage}</span>}
            {!display && <span className="chip-pill">{strings.plant.dayN(daysSince(p.acquired_at))}</span>}
            {placeLink ? (
              <Link to={placeLink} className="chip-pill chip-link">
                {where}
              </Link>
            ) : (
              <span className="chip-pill">{where}</span>
            )}
            {!alive && <Badge tone="plain">{strings.plants.endStatus[p.status as EndStatus]}</Badge>}
            {alive && <ModifierChips p={p} onSettling={() => setSheet("settling")} />}
          </div>

          {issueCards}

          <div className="stack-tight">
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
              {alive && !display && (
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
          </div>

          {moneyCard}
          {pl?.type === "site" && <WhereItSits p={p} systemId={pl.system_id} />}
          {pl?.type === "site" && species && <PlantReadings p={p} species={species} systemId={pl.system_id} />}
          {hasHarvests && <HarvestCard data={harvests.data!} endedAt={p.ended_at} plantId={p.id} species={p.species} />}
          {species && <CareTargets p={p} species={species} open={() => setSheet("targets")} />}

          <section className="stack-tight" aria-label={strings.plant.history}>
            <div className="section-h">
              <h2>{strings.plant.history}</h2>
              {events.length > 5 && <Link to={`/plants/${p.id}/history`}>{strings.plant.seeAll(events.length)}</Link>}
            </div>
            <Card pad>
              <TimelineList events={events.slice(0, 5)} onOpen={setEntry} plant />
            </Card>
          </section>
        </>
      )}

      <HarvestSheet open={sheet === "harvest"} plantId={p.id} plantName={p.name} onClose={close} />
      <Sheet open={sheet === "note"} title={strings.plant.noteTitle} sub={p.name} onClose={close}>
        <NoteForm plantId={p.id} onDone={close} />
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
      <Sheet open={sheet === "more"} title={p.name} closeLabel={strings.actions.close} onClose={close}>
        <MoreCare
          scope={careScope}
          onPick={(t) => {
            close();
            careLog.log(t);
          }}
        />
        <div className="care-more-h muted small">{strings.plant.thisPlant}</div>
        <div className="kit-card">
          {alive && <MoreModifiers p={p} onDone={close} />}
          <button type="button" className="kit-row kit-row-go" onClick={() => setSheet("details")}>
            <span className="kit-row-main">
              <span className="kit-row-title">{strings.plant.editDetails}</span>
            </span>
          </button>
          {alive && p.origin_batch_id && (
            <button type="button" className="kit-row kit-row-go" onClick={() => setSheet("putBack")}>
              <span className="kit-row-main">
                <span className="kit-row-title">{strings.plant.putBack}</span>
              </span>
            </button>
          )}
        </div>
        <div className="kit-card">
          <button type="button" className="kit-row kit-row-danger" onClick={() => setSheet("end")}>
            <span className="kit-row-main">
              <span className="kit-row-title">{strings.plant.end}</span>
            </span>
          </button>
        </div>
      </Sheet>
      <Sheet open={sheet === "putBack"} title={strings.plant.putBack} sub={p.name} onClose={close}>
        {sheet === "putBack" && <PutBackForm p={p} />}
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
      <EntrySheet plantId={p.id} event={entry} onClose={() => setEntry(null)} />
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
