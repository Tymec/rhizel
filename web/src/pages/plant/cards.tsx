import {
  type CareKind,
  daysBetween,
  effectiveProfile,
  localClock,
  type PlantView,
  READING_METRICS,
  relTime,
  siteLabel,
  type TimelineEvent,
  todayIn,
} from "@rhizel/shared";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { useAreas } from "../../api/areaQueries";
import { type Scope, useCareStatus, useSettings } from "../../api/careQueries";
import { useAnswerDryLevel, type useHealthIssues, useResolveIssue } from "../../api/plantQueries";
import { useVessel } from "../../api/propagationQueries";
import { type SpeciesView, useLocations, usePlants, useSpeciesIcons, useSystem } from "../../api/queries";
import { useSingleFlight } from "../../api/singleFlight";
import { AreaKindIcon } from "../../components/areas/AreaKindIcon";
import { CARE_ICON, careLabel, careSub, kindLabel, tileStatus, useToday } from "../../components/care/careWords";
import { ReadingsCard } from "../../components/care/ReadingsCard";
import { agoText } from "../../components/external/externalWords";
import { Icon } from "../../components/icons";
import { Card, Row } from "../../components/kit";
import { LidMap, occupantsBySite } from "../../components/LidMap";
import { errorText } from "../../components/SaveForm";
import { Tile } from "../../components/Tile";
import { TIMELINE_FILTERS, type TimelineFilter, TimelineList } from "../../components/Timeline";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { VESSEL_ICON } from "../Propagation";
import { careRank } from "./focus";

export function OpenIssue({
  plantId,
  issue,
  onTreat,
  onEdit,
}: {
  plantId: string;
  issue: NonNullable<ReturnType<typeof useHealthIssues>["data"]>[number];
  onTreat: () => void;
  onEdit?: () => void;
}) {
  const resolve = useSingleFlight(useResolveIssue(plantId));
  const toast = useToast();
  return (
    <div className="alert-card">
      <div className="alert-body">
        <b>{issue.name}</b>
        <span className="muted small">
          {[strings.plant.since(relTime(issue.started_at)), strings.plant.treatments(issue.treatments.length)].join(
            " · ",
          )}
        </span>
      </div>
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
        {onEdit && (
          <button type="button" className="button-soft" onClick={onEdit}>
            {strings.issueEdit.edit}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Where a plant sits when there is no lid map to show: in a vessel, or in a system that isn't a grid. One row to
 * that place, with the area it stands in (its kind icon, or the place's own when it has none), and Move.
 */
export function WherePlace({ p, onMove }: { p: PlantView; onMove: () => void }) {
  const pl = p.placement;
  const vesselId = pl?.type === "vessel" ? pl.vessel_id : "";
  const systemId = pl?.type === "site" ? pl.system_id : "";
  const vessel = useVessel(vesselId, pl?.type === "vessel");
  const system = useSystem(systemId, pl?.type === "site");
  const areas = useAreas(pl?.location_id, Boolean(pl?.area_id));
  const rooms = useLocations();
  if (!pl) return null;
  if (pl.type === "site" && (!system.data || system.data.layout.type === "grid")) return null;
  const kind = pl.area_id ? areas.data?.find((a) => a.id === pl.area_id)?.kind : undefined;
  const lead = kind ? (
    <AreaKindIcon kind={kind} size={20} />
  ) : pl.area_id ? undefined : pl.type === "vessel" ? (
    <Icon name={vessel.data ? VESSEL_ICON[vessel.data.kind] : "propagate"} size={20} />
  ) : (
    <Icon name={system.data?.type === "soil_pot" ? "pot" : "trays"} size={20} />
  );
  const what =
    pl.type === "vessel"
      ? vessel.data
        ? strings.propagation.kinds[vessel.data.kind]
        : null
      : system.data
        ? strings.systemTypes[system.data.type]
        : null;
  const sub = [what, rooms.data?.find((r) => r.id === pl.location_id)?.name, pl.area_name].filter(Boolean).join(" · ");
  return (
    <section className="stack-tight" aria-label={strings.plant.whereItSits}>
      <div className="section-h">
        <h2>{strings.plant.whereItSits}</h2>
        <button type="button" className="link-button" onClick={onMove}>
          {strings.plant.tiles.move}
        </button>
      </div>
      <Card>
        <Row
          to={pl.type === "vessel" ? `/vessels/${pl.vessel_id}` : `/systems/${pl.system_id}`}
          lead={lead}
          title={pl.type === "vessel" ? pl.vessel_name : pl.system_name}
          sub={sub}
          chevron
        />
      </Card>
    </section>
  );
}

export function WhereItSits({ p, systemId }: { p: PlantView; systemId: string }) {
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

/** Kinds More care always offers, ruled or not (doses are logged here, design §5.7). */
const MORE_EXTRAS: Record<Scope["type"], readonly CareKind[]> = {
  system: ["ph_adjust", "ec_adjust", "flush", "clean", "check"],
  vessel: ["change_water", "mist", "check"],
  plant: ["prune", "wipe_leaves", "treat", "repot"],
  equipment: [],
};

/** A soil pot has no nutrient solution to correct. */
const NOT_FOR_SOIL: readonly CareKind[] = ["ph_adjust", "ec_adjust"];

/**
 * More care: every care kind of the plant's scopes as tiles, then "The plant" tiles. Kinds with a reminder come
 * first, whatever they belong to (the pot's "Water" before the plant's "Prune"), then kinds without one, then what
 * More care always offers. A kind shows once: an always-offered one that a scope already lists is left out.
 */
export function PlantMoreCare({
  scope,
  soil = false,
  onPick,
  children,
}: {
  scope: Scope;
  /** The plant lives in a soil pot. */
  soil?: boolean;
  onPick: (t: { scope: Scope; place: string; kind: CareKind; text?: string | null }) => void;
  children?: ReactNode;
}) {
  const status = useCareStatus(scope);
  const today = useToday();
  const groups = status.data ?? [];
  const listed = groups.flatMap((g) =>
    g.kinds.map((k) => ({
      key: `${g.scope.id}:${k.rule_id ?? k.kind}`,
      scope: g.scope,
      kind: k.kind,
      text: k.text,
      label: careLabel(k),
      sub: careSub(k, today),
      status: tileStatus(k),
      reminded: k.state !== "none" || !!k.paused,
    })),
  );
  const taken = new Set(listed.map((t) => `${t.kind}:${t.text ?? ""}`));
  const offered = groups.flatMap((g) =>
    MORE_EXTRAS[g.scope.type]
      .filter((kind) => !(soil && NOT_FOR_SOIL.includes(kind)))
      .filter((kind) => !taken.has(`${kind}:`) && !!taken.add(`${kind}:`))
      .map((kind) => ({
        key: `${g.scope.id}:${kind}`,
        scope: g.scope,
        kind,
        text: null as string | null,
        label: kindLabel(kind, null),
        sub: "",
        status: "none" as const,
      })),
  );
  const tiles = [
    // The main care leads ("Water" before "Check"), in the order the focus card uses.
    ...listed.filter((t) => t.reminded).sort((a, b) => careRank(a.kind) - careRank(b.kind)),
    ...listed.filter((t) => !t.reminded),
    ...offered,
  ];
  return (
    <div className="stack">
      <section className="stack-tight" aria-label={strings.plantFocus.care}>
        <div className="care-more-h muted small">{strings.plantFocus.care}</div>
        <div className="tiles care-tiles">
          {tiles.map((t) => (
            <Tile
              key={t.key}
              icon={CARE_ICON[t.kind]}
              label={t.label}
              sub={t.sub || undefined}
              status={t.status}
              onClick={() => onPick({ scope: t.scope, place: t.scope.name, kind: t.kind, text: t.text })}
            />
          ))}
        </div>
      </section>
      {children}
    </div>
  );
}

/**
 * A soil-pot plant's readings: the newest moisture with its time, a bar marked at the dry level, and, while the pot
 * node's probe isn't calibrated, why watering stays on the schedule with a link to calibrate it. A device's reading
 * (MQ) says which device it is from and, once quiet, that watering is on the schedule; it is never calibrated here.
 */
export function SoilMoistureCard({ p }: { p: PlantView }) {
  const m = p.soil_moisture;
  const tz = useSettings().data?.timezone ?? "UTC";
  const status = useCareStatus({ type: "plant", id: p.id });
  if (!m) return null;
  const M = strings.plant.moisture;
  const days = (status.data ?? []).flatMap((g) => g.kinds).find((k) => k.kind === "water")?.every_days ?? null;
  const pct = m.unit === "%";
  const value = m.value === null ? null : pct ? strings.plant.dry.value(Math.round(m.value)) : `${m.value} ${m.unit}`;
  // Today's reading says its time; an older one (the node went quiet, or a quiet device's) says how long ago.
  const clock = m.at ? localClock(new Date(m.at), tz) : null;
  // A quiet device's reading says how long ago in hours too: it is never shown as the time of a fresh one.
  const at =
    !m.at || !clock
      ? null
      : m.stale
        ? agoText(m.at)
        : daysBetween(clock.date, todayIn(tz)) <= 0
          ? clock.time
          : relTime(m.at);
  const schedule = days !== null ? M.onSchedule(days) : null;
  const dry = p.dry_level?.pct ?? null;
  return (
    <section className="stack-tight" aria-label={M.title}>
      <div className="section-h">
        <h2>{M.title}</h2>
      </div>
      <Card pad className="soil-moisture">
        <div className="soil-moisture-now">
          <b className="tabular">{value ? (at ? M.now(value, at) : value) : M.noReading}</b>
          {dry !== null && <span className="muted small">{strings.plant.dry.dryAt(dry)}</span>}
        </div>
        {pct && m.value !== null && (
          <div className="bar soil-moisture-bar" role="img" aria-label={M.bar(value ?? "")}>
            <span style={{ width: `${Math.max(0, Math.min(100, m.value))}%` }} />
            {dry !== null && <i className="soil-moisture-mark" title={M.dryMark} style={{ left: `${dry}%` }} />}
          </div>
        )}
        {m.source === "device" ? (
          <p className="muted small soil-moisture-cal">
            {[M.fromDevice(m.device_name ?? ""), m.stale ? M.quiet : null, m.stale ? schedule : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : (
          m.calibrated === false &&
          m.node_id !== null &&
          m.entity_id !== null && (
            <p className="muted small soil-moisture-cal">
              {[M.needsCalibrating, schedule].filter(Boolean).join(" · ")}
              {" · "}
              <Link to={`/nodes/${m.node_id}?calibrate=${encodeURIComponent(m.entity_id)}`}>{M.calibrate}</Link>
            </p>
          )
        )}
      </Card>
    </section>
  );
}

/** Readings of the plant's system against this plant's stage targets (hydro only). */
export function PlantReadings({ p, species, systemId }: { p: PlantView; species: SpeciesView; systemId: string }) {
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

const HISTORY_CHIPS: TimelineFilter[] = ["all", "care", "harvest", "health", "notes"];

/** Wide screens: the history beside the page, with filter chips and the last 8 entries. */
export function HistoryCard({
  plantId,
  events,
  onOpen,
}: {
  plantId: string;
  events: TimelineEvent[];
  onOpen: (e: TimelineEvent) => void;
}) {
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const shown = events.filter(TIMELINE_FILTERS[filter]);
  return (
    <section className="stack-tight" aria-label={strings.plant.history}>
      <div className="section-h">
        <h2>{strings.plant.history}</h2>
        {events.length > 8 && <Link to={`/plants/${plantId}/history`}>{strings.plant.seeAll(events.length)}</Link>}
      </div>
      <div className="kit-card card-section history-card">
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
        <TimelineList events={shown.slice(0, 8)} onOpen={onOpen} plant />
      </div>
    </section>
  );
}

const fmt = (r?: [number, number]) => (r ? `${r[0]}–${r[1]}` : "—");

/** Care targets of the plant's stage: a headed section with its card (it sits inside "About this plant"). */
export function CareTargets({
  p,
  species,
  open,
  soil = false,
}: {
  p: PlantView;
  species: SpeciesView;
  open: () => void;
  /** A soil pot has no water to hold pH or EC: only its dry level is a target. */
  soil?: boolean;
}) {
  const profile = effectiveProfile(species, p.stage.stage, p.care_overrides);
  const shown = soil ? [] : READING_METRICS.filter((m) => profile[m]);
  const dry = p.dry_level;
  return (
    <section className="stack-tight" aria-label={strings.plant.careTargets}>
      <div className="section-h">
        <h2>{strings.plant.careTargets}</h2>
        {p.status === "alive" && (
          <button type="button" className="link-button" onClick={open}>
            {strings.plant.editOverrides}
          </button>
        )}
      </div>
      <Card className="plant-targets">
        {shown.length === 0 && !dry && <p className="muted small">{strings.plant.noTargets}</p>}
        {shown.map((m) => (
          <div key={m} className="target-row">
            <span>{strings.species.metrics[m]}</span>
            <span className="muted tabular">{fmt(profile[m])}</span>
          </div>
        ))}
        {dry && (
          <div className="target-row">
            <span>{strings.plant.dry.label}</span>
            <span className="muted tabular">
              {strings.plant.dry.value(dry.pct)} · {strings.plant.dry.sources[dry.source] ?? dry.source}
            </span>
          </div>
        )}
      </Card>
    </section>
  );
}

/**
 * A learned dry level for a soil pot, as a question at the top of the page: accept it as the plant's own, or not now
 * (either way it waits for five more waterings before asking again). Hidden while suggestions are switched off.
 */
export function DrySuggestion({ p }: { p: PlantView }) {
  const answer = useSingleFlight(useAnswerDryLevel(p.id));
  const toast = useToast();
  const settings = useSettings();
  const dry = p.dry_level;
  const D = strings.plant.dry;
  if (!dry?.suggestion || p.status !== "alive" || !settings.data || settings.data.suggest_dry_levels === false)
    return null;
  const { pct, median_of } = dry.suggestion;
  return (
    <div className="alert-card is-suggest">
      <div className="alert-body">
        <b>{pct > dry.pct ? D.sooner(p.name) : D.later(p.name)}</b>
        <span className="muted small">{D.body(median_of, pct, dry.pct)}</span>
      </div>
      <div className="alert-actions">
        <button
          type="button"
          className="button-main"
          disabled={answer.isPending}
          onClick={() =>
            answer.mutate("accept", {
              onSuccess: () => toast.show(D.accepted(pct)),
              onError: (e) => toast.show(errorText(e)),
            })
          }
        >
          {D.accept(pct)}
        </button>
        <button
          type="button"
          className="button-soft"
          disabled={answer.isPending}
          onClick={() => answer.mutate("dismiss", { onError: (e) => toast.show(errorText(e)) })}
        >
          {D.notNow}
        </button>
      </div>
    </div>
  );
}
