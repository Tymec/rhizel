import {
  type CareKind,
  effectiveProfile,
  type PlantView,
  READING_METRICS,
  relTime,
  siteLabel,
  type TimelineEvent,
} from "@rhizel/shared";
import { useState } from "react";
import { Link } from "react-router";
import { useAreas } from "../../api/areaQueries";
import { type Scope, useCareStatus } from "../../api/careQueries";
import { type useHealthIssues, useResolveIssue } from "../../api/plantQueries";
import { useVessel } from "../../api/propagationQueries";
import { type SpeciesView, useLocations, usePlants, useSpeciesIcons, useSystem } from "../../api/queries";
import { useSingleFlight } from "../../api/singleFlight";
import { AreaKindIcon } from "../../components/areas/AreaKindIcon";
import { CARE_ICON, careSub, kindLabel, useToday } from "../../components/care/careWords";
import { ReadingsCard } from "../../components/care/ReadingsCard";
import { Icon } from "../../components/icons";
import { Card, Row } from "../../components/kit";
import { LidMap, occupantsBySite } from "../../components/LidMap";
import { TIMELINE_FILTERS, type TimelineFilter, TimelineList } from "../../components/Timeline";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { VESSEL_ICON } from "../Propagation";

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
export const primaryCare = (kind: CareKind, scope: Scope) => scope.type === "plant" || PRIMARY_CARE.includes(kind);
/** Kinds More… always offers, ruled or not (doses are logged here, design §5.7). */
const MORE_EXTRAS: Record<Scope["type"], readonly CareKind[]> = {
  system: ["ph_adjust", "ec_adjust", "flush", "clean", "check"],
  vessel: ["change_water", "mist", "check"],
  plant: ["prune", "wipe_leaves", "treat", "repot"],
};

/** More…: every care kind of the plant's scopes not on the tiles, no-reminder ones included. */
export function MoreCare({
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
            <div className="care-more-h muted small">{strings.plant.scopeHead(g.scope.name, g.scope.type)}</div>
            <div className="kit-card">
              {items.map((it) => (
                <Row
                  key={`${it.kind}:${it.text ?? ""}`}
                  lead={<Icon name={CARE_ICON[it.kind]} size={20} />}
                  title={kindLabel(it.kind, it.text)}
                  sub={it.sub || undefined}
                  chevron
                  onClick={() => onPick({ scope: g.scope, place: g.scope.name, kind: it.kind, text: it.text })}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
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

export function CareTargets({ p, species, open }: { p: PlantView; species: SpeciesView; open: () => void }) {
  const profile = effectiveProfile(species, p.stage.stage, p.care_overrides);
  const shown = READING_METRICS.filter((m) => profile[m]);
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
