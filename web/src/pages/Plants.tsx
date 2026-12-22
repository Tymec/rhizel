import { type PlantView, type SystemView, siteLabel } from "@rhizel/shared";
import type { CSSProperties } from "react";
import { useState } from "react";
import { Link } from "react-router";
import { useCareSummary } from "../api/careQueries";
import { useLocations, usePlants, useSpeciesIcons, useSystems } from "../api/queries";
import { ActionMenu } from "../components/ActionMenu";
import { PhoneSafetyLink } from "../components/BottomNav";
import { shortDay, useDaysSince } from "../components/care/careWords";
import { GearRow, shownGear } from "../components/gear/GearRow";
import { Icon } from "../components/icons";
import { Badge, Card, EmptyBox, GroupHeader, Row } from "../components/kit";
import { MoreButton } from "../components/MoreButton";
import { PlantIcon } from "../components/PlantIcon";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { hasText, normalize, otherName } from "../search";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { AddPlantSheet } from "./AddPlant";
import { ModifierBadges } from "./plant/modifiers";

/**
 * Where a plant sits, as a group key and a plain-words spot. A pot or jar with one place for one plant is not a
 * group of its own: its plant is listed under the room, so ten houseplants are one list, not ten headings.
 */
function whereOf(p: PlantView, systems: Map<string, SystemView>, roomName: Map<string, string>) {
  const pl = p.placement;
  const room = (pl && roomName.get(pl.location_id)) || "";
  if (!pl) return { key: "none", title: strings.plants.notPlaced, sub: "", home: "", spot: "" };
  if (pl.type === "vessel")
    return { key: `v:${pl.vessel_id}`, title: pl.vessel_name, sub: room, home: pl.vessel_name, spot: "" };
  const s = systems.get(pl.system_id);
  if (s?.layout.type === "single" && room) {
    // The pot's name goes at the end of the row, unless it only repeats the plant's ("Basil" in "Basil pot").
    const own = pl.system_name.toLowerCase().startsWith(p.name.toLowerCase());
    return { key: `r:${pl.location_id}`, title: room, sub: "", home: pl.system_name, spot: own ? "" : pl.system_name };
  }
  return {
    key: `s:${pl.system_id}`,
    title: pl.system_name,
    sub: room,
    home: pl.system_name,
    spot: s ? siteLabel(s.layout, pl.site_key) : "",
  };
}

export function Plants() {
  const wide = useWide();
  const daysSince = useDaysSince();
  const plants = usePlants({ status: "all" });
  const systems = useSystems();
  const locations = useLocations();
  const iconOf = useSpeciesIcons();
  const summary = useCareSummary();
  const [query, setQuery] = useState("");
  const [showEnded, setShowEnded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addMenu, setAddMenu] = useState(false);

  const sysMap = new Map(systems.data?.map((s) => [s.id, s]));
  const roomName = new Map(locations.data?.map((l) => [l.id, l.name]));
  // The groups need the pots and the rooms too: waiting for them keeps the list from re-forming on first paint.
  const ready = !!plants.data && !systems.isPending && !locations.isPending;
  const all = ready ? (plants.data ?? []) : [];
  const alive = all.filter((p) => p.status === "alive");
  const ended = all.filter((p) => p.status !== "alive");
  const shown = showEnded ? all : alive;
  // A pot or system one plant has to itself has no row here, so the plant's row shows its gear; shared ones don't.
  const homeOf = (p: PlantView) =>
    !p.placement ? p.id : p.placement.type === "site" ? p.placement.system_id : p.placement.vessel_id;
  const living = new Map<string, number>();
  for (const p of alive) living.set(homeOf(p), (living.get(homeOf(p)) ?? 0) + 1);
  const q = normalize(query.trim());
  // What a plant's row shows of its names (pot, kind, cultivar), and the other name that matched when none of them did.
  // Joined, so a search for two of the words ("basil sweet") still finds the plant.
  const visibleNames = (p: PlantView) =>
    [p.name, p.species.common, p.cultivar ?? "", whereOf(p, sysMap, roomName).home].join(" ");
  const matches = q
    ? shown.filter((p) => hasText(q, visibleNames(p)) || otherName(q, p.aliases, visibleNames(p)) !== undefined)
    : shown;

  const groups = new Map<string, { title: string; sub: string; plants: PlantView[] }>();
  for (const p of matches) {
    const w = whereOf(p, sysMap, roomName);
    const key = p.status === "alive" ? w.key : "ended";
    const g = groups.get(key) ?? {
      title: p.status === "alive" ? w.title : strings.plants.ended,
      sub: p.status === "alive" ? w.sub : "",
      plants: [],
    };
    g.plants.push(p);
    groups.set(key, g);
  }
  const endedGroup = groups.get("ended");
  if (endedGroup) {
    groups.delete("ended");
    groups.set("ended", endedGroup);
  }

  return (
    <section className="page page-plants stack">
      <header className="page-head tab-head">
        <div className="page-head-main">
          <h1>{strings.pages.plants}</h1>
          {ready && (
            <p className={alive.length ? "muted" : "muted zero-line"}>{strings.plants.growing(alive.length)}</p>
          )}
        </div>
        <div className="page-head-actions">
          {wide ? (
            <>
              <Link to="/plants/import" className="button-outline">
                {strings.plants.bulkAdd}
              </Link>
              <button type="button" className="button-primary" onClick={() => setAdding(true)}>
                <Icon name="plus" size={18} />
                {strings.actions.add}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="square-button"
                aria-label={strings.plants.addMenu}
                aria-haspopup="dialog"
                onClick={() => setAddMenu(true)}
              >
                <Icon name="plus" size={20} />
              </button>
              <PhoneSafetyLink />
              <MoreButton />
            </>
          )}
        </div>
      </header>
      <div className="plants-toolbar">
        <div className="search-field">
          <Icon name="search" size={17} />
          <input
            type="search"
            className="search-input"
            placeholder={strings.plants.search}
            aria-label={strings.plants.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="icon-button search-clear"
              aria-label={strings.actions.close}
              onClick={() => setQuery("")}
            >
              <Icon name="close" size={15} />
            </button>
          )}
        </div>
      </div>
      {plants.error && <p className="form-error">{loadErrorText(plants.error)}</p>}
      {!ready && !plants.error && <Skeleton kind="rows" rows={4} />}
      {ready && all.length === 0 && (
        <EmptyBox icon="plants" text={strings.plants.none} to="/plants/new" link={strings.plants.add} />
      )}
      {q && matches.length === 0 && <p className="muted">{strings.plants.noMatch(query.trim())}</p>}
      <div className="stack stagger plant-groups">
        {[...groups.entries()].map(([key, g], i) => (
          <div key={key} style={{ "--i": i } as CSSProperties}>
            <GroupHeader title={g.title} sub={g.sub} count={g.plants.length} />
            <Card>
              {g.plants.map((p) => {
                const also = q ? otherName(q, p.aliases, visibleNames(p)) : undefined;
                const gear = p.status === "alive" && living.get(homeOf(p)) === 1 && shownGear(p, "card").length > 0;
                const hasBadges =
                  gear ||
                  also !== undefined ||
                  p.open_issues > 0 ||
                  (p.status === "alive" &&
                    (Boolean(p.recovery) || p.modifiers.includes("resting") || p.modifiers.includes("display")));
                return (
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
                    dim={p.status !== "alive"}
                    sub={
                      p.status !== "alive"
                        ? [
                            p.species.common,
                            strings.plants.endStatus[p.status as keyof typeof strings.plants.endStatus],
                            p.ended_at && shortDay(p.ended_at.slice(0, 10)),
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : (p.tracking === "display"
                            ? [p.species.common]
                            : [
                                // As on the plant's page: the kind is left out when the name already says it.
                                ...(p.name.toLowerCase().includes(p.species.common.toLowerCase())
                                  ? []
                                  : [p.species.common]),
                                strings.stages[p.stage.stage] ?? p.stage.stage,
                                strings.plants.day(daysSince(p.acquired_at)),
                              ]
                          ).join(" · ")
                    }
                    badges={
                      hasBadges ? (
                        <>
                          {also !== undefined && (
                            <span className="search-also muted small">{strings.search.alsoCalled(also)}</span>
                          )}
                          {gear && <GearRow thing={p} scope="card" />}
                          <ModifierBadges p={p} />
                          {p.open_issues > 0 && <Badge tone="warn">{strings.plants.issues(p.open_issues)}</Badge>}
                        </>
                      ) : undefined
                    }
                    side={p.status === "alive" ? whereOf(p, sysMap, roomName).spot || undefined : undefined}
                  />
                );
              })}
            </Card>
          </div>
        ))}
      </div>
      {ended.length > 0 && (
        <button type="button" className="button-soft" onClick={() => setShowEnded((v) => !v)}>
          {showEnded ? strings.plants.hideEnded : strings.plants.showEnded(ended.length)}
        </button>
      )}
      <ActionMenu
        open={addMenu}
        title={strings.plants.addMenu}
        onClose={() => setAddMenu(false)}
        items={[
          {
            key: "one",
            label: strings.plants.add,
            icon: <Icon name="plants" size={20} />,
            onSelect: () => setAdding(true),
          },
          { key: "many", label: strings.plants.addSeveral, icon: <Icon name="plus" size={20} />, to: "/plants/import" },
        ]}
      />
      <AddPlantSheet open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
