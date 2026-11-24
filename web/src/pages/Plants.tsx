import { type PlantView, type SystemView, siteLabel } from "@rhizel/shared";
import type { CSSProperties } from "react";
import { useState } from "react";
import { Link } from "react-router";
import { useCareSummary } from "../api/careQueries";
import { useLocations, usePlants, useSpeciesIcons, useSystems } from "../api/queries";
import { useDaysSince } from "../components/care/careWords";
import { Badge, Card, GroupHeader, PageTitle, Row } from "../components/kit";
import { PlantIcon } from "../components/PlantIcon";
import { errorText } from "../components/SaveForm";
import { normalize } from "../search";
import { strings } from "../strings";
import { ModifierBadges } from "./plant/modifiers";

/** Where a plant sits, as a group key and a plain-words spot. */
export function whereOf(p: PlantView, systems: Map<string, SystemView>) {
  const pl = p.placement;
  if (!pl) return { key: "none", title: strings.plants.notPlaced, location: null, spot: "" };
  if (pl.type === "vessel")
    return { key: `v:${pl.vessel_id}`, title: pl.vessel_name, location: pl.location_id, spot: "" };
  const s = systems.get(pl.system_id);
  return {
    key: `s:${pl.system_id}`,
    title: pl.system_name,
    location: pl.location_id,
    spot: s ? siteLabel(s.layout, pl.site_key) : "",
  };
}

export function Plants() {
  const daysSince = useDaysSince();
  const plants = usePlants({ status: "all" });
  const systems = useSystems();
  const locations = useLocations();
  const iconOf = useSpeciesIcons();
  const summary = useCareSummary();
  const [query, setQuery] = useState("");
  const [showEnded, setShowEnded] = useState(false);

  const sysMap = new Map(systems.data?.map((s) => [s.id, s]));
  const roomName = new Map(locations.data?.map((l) => [l.id, l.name]));
  const all = plants.data ?? [];
  const alive = all.filter((p) => p.status === "alive");
  const ended = all.filter((p) => p.status !== "alive");
  const shown = showEnded ? all : alive;
  const q = normalize(query.trim());
  const matches = q
    ? shown.filter((p) =>
        normalize([p.name, p.species.common, p.cultivar ?? "", whereOf(p, sysMap).title].join(" ")).includes(q),
      )
    : shown;

  const groups = new Map<string, { title: string; sub: string; plants: PlantView[] }>();
  for (const p of matches) {
    const w = whereOf(p, sysMap);
    const key = p.status === "alive" ? w.key : "ended";
    const g = groups.get(key) ?? {
      title: p.status === "alive" ? w.title : strings.plants.ended,
      sub: p.status === "alive" && w.location ? (roomName.get(w.location) ?? "") : "",
      plants: [],
    };
    g.plants.push(p);
    groups.set(key, g);
  }

  return (
    <section className="page stack">
      <PageTitle title={strings.pages.plants} aside={strings.plants.growing(alive.length)} />
      <div className="header-actions">
        <Link to="/plants/new" className="button-main as-link">
          {strings.plants.add}
        </Link>
        <Link to="/plants/import" className="button-soft as-link">
          {strings.plants.bulkAdd}
        </Link>
      </div>
      <input
        type="search"
        className="search-input"
        placeholder={strings.plants.search}
        aria-label={strings.plants.search}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {plants.error && <p className="form-error">{errorText(plants.error)}</p>}
      {plants.data && all.length === 0 && <p className="muted">{strings.plants.none}</p>}
      {q && matches.length === 0 && <p className="muted">{strings.plants.noMatch(query.trim())}</p>}
      <div className="stack stagger plant-groups">
        {[...groups.entries()].map(([key, g], i) => (
          <div key={key} style={{ "--i": i } as CSSProperties}>
            <GroupHeader title={g.title} sub={g.sub} count={g.plants.length} />
            <Card>
              {g.plants.map((p) => (
                <Row
                  key={p.id}
                  to={`/plants/${p.id}`}
                  lead={
                    <PlantIcon
                      icon={iconOf(p.species.id)}
                      photoUrl={p.photo_thumb}
                      label={p.name}
                      dot={summary.data?.[`plant:${p.id}`]?.worst?.state === "overdue"}
                    />
                  }
                  title={p.name}
                  sub={(p.tracking === "display"
                    ? [p.species.common]
                    : [
                        p.species.common,
                        strings.stages[p.stage.stage] ?? p.stage.stage,
                        strings.plants.day(daysSince(p.acquired_at)),
                      ]
                  ).join(" · ")}
                  side={
                    <>
                      {p.status === "alive"
                        ? whereOf(p, sysMap).spot
                        : strings.plants.endStatus[p.status as keyof typeof strings.plants.endStatus]}
                      <ModifierBadges p={p} />
                      {p.open_issues > 0 && <Badge tone="warn">{strings.plants.issues(p.open_issues)}</Badge>}
                    </>
                  }
                />
              ))}
            </Card>
          </div>
        ))}
      </div>
      {ended.length > 0 && (
        <button type="button" className="button-soft" onClick={() => setShowEnded((v) => !v)}>
          {showEnded ? strings.plants.hideEnded : strings.plants.showEnded(ended.length)}
        </button>
      )}
    </section>
  );
}
