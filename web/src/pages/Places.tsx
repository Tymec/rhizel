import { daysBetween, type PlantView, relTime, type SystemView, type VesselView } from "@rhizel/shared";
import { type CSSProperties, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useAreas } from "../api/areaQueries";
import { type CareSummary, useCareSummary } from "../api/careQueries";
import { useCreateLocation, useLocations, usePlants, useSpeciesIcons, useSystems, useVessels } from "../api/queries";
import { useSafety } from "../api/safetyQueries";
import { useSingleFlight } from "../api/singleFlight";
import { PhoneSafetyLink } from "../components/BottomNav";
import { kindLabel, useToday } from "../components/care/careWords";
import { TextField } from "../components/fields";
import { ProductForm } from "../components/gear/ProductForm";
import { HeatedBadge } from "../components/HeatedBadge";
import { Icon } from "../components/icons";
import { EmptyBox, Panel, Segmented } from "../components/kit";
import { LidMap, occupantsBySite } from "../components/LidMap";
import { MoreButton } from "../components/MoreButton";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet, SheetFooter } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { shown, useExtras } from "../extras";
import { searchAll } from "../search";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { VESSEL_ICON } from "./Propagation";
import { ShelfSummary, ShelfTab } from "./ShelfTab";

type Sum = CareSummary[string] | undefined;

/** The worst care state in words, "+N more" when several are due (UI design §6.4). */
function careLine(sum: Sum, today: string): { tone: "ok" | "warn" | "plain"; text: string } {
  const w = sum?.worst;
  if (!w || w.state === "ok" || w.state === "none") return { tone: "ok", text: strings.places.status.ok };
  const text = strings.care.statusWords(kindLabel(w.kind, w.text), daysBetween(today, w.due));
  const more = sum.due_count > 1 ? ` · ${strings.care.more(sum.due_count - 1)}` : "";
  return { tone: w.state === "overdue" ? "warn" : "plain", text: text + more };
}

function status(s: SystemView, sum: Sum, today: string): { tone: "ok" | "warn" | "plain"; text: string } {
  if (s.status === "commissioning") return { tone: "warn", text: strings.places.status.leakTest };
  if (s.leak_test?.stale) return { tone: "warn", text: strings.places.status.staleLeakTest };
  return careLine(sum, today);
}

const readingLine = (sum: Sum) =>
  sum?.reading
    ? strings.care.readingLine(sum.reading.ph, sum.reading.ec, relTime(sum.reading.time))
    : strings.places.noReadings;

/** Uniform card: a 96 px square map, then four lined-up lines (UI design §6.4). */
function PlaceCard({
  s,
  plants,
  iconOf,
  sum,
  maintActive,
}: {
  s: SystemView;
  plants: PlantView[] | undefined;
  iconOf: ReturnType<typeof useSpeciesIcons>;
  sum: Sum;
  maintActive?: boolean;
}) {
  const occupants = occupantsBySite(plants, s.id, iconOf);
  const active = s.sites.filter((x) => x.status === "active").map((x) => x.site_key);
  const soil = s.type === "soil_pot";
  const here = (plants ?? []).filter((p) => p.placement?.type === "site" && p.placement.system_id === s.id);
  const today = useToday();
  const st = status(s, sum, today);
  const volume = s.reservoir?.volume_l ?? s.container?.volume_l;
  return (
    <Link to={`/systems/${s.id}`} className="place-card">
      <span className="place-card-pic">
        {soil ? (
          here.length === 0 ? (
            <span className="place-card-pic-empty">
              <Icon name="pot" size={28} />
            </span>
          ) : here.length === 1 ? (
            <span className="place-card-icons-one">
              <PlantIcon icon={iconOf(here[0]!.species.id)} photoUrl={here[0]!.photo_thumb} label={here[0]!.name} />
            </span>
          ) : (
            <span className="place-card-icons">
              {here.slice(0, 4).map((p) => (
                <PlantIcon key={p.id} icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />
              ))}
            </span>
          )
        ) : (
          <LidMap layout={s.layout} keys={active} occupants={occupants} size="mini" />
        )}
      </span>
      <span className="place-card-text">
        <span className="place-card-name">
          <b>{s.name}</b>
          {s.is_test && <span className="badge badge-plain node-sim">{strings.nodes.testBadge}</span>}
          <HeatedBadge heated={s.heated} />
          {maintActive && <span className="badge badge-warn node-sim">{strings.safety.maintBadge}</span>}
        </span>
        <span className="muted">
          {strings.systemTypes[s.type]}
          {/* Non-breaking, so a wrapped line never leaves the unit alone. */}
          {volume ? `\u00a0· ${strings.places.litres(volume).replace(" ", "\u00a0")}` : ""}
        </span>
        <span className="ellipsis muted tabular">
          {soil
            ? strings.places.plantCount(
                here.filter((p) => p.tracking !== "display").length,
                here.filter((p) => p.tracking === "display").length,
              )
            : readingLine(sum)}
        </span>
        <span className={`place-card-status tone-${st.tone}`}>{st.text}</span>
      </span>
    </Link>
  );
}

/** A propagation vessel in a room panel: same card shape, tagged "Vessel" (UI design §11.5). */
function VesselCard({
  v,
  plants,
  iconOf,
  sum,
}: {
  v: VesselView;
  plants: PlantView[] | undefined;
  iconOf: ReturnType<typeof useSpeciesIcons>;
  sum: Sum;
}) {
  const today = useToday();
  const st = careLine(sum, today);
  const here = (plants ?? []).filter((p) => p.placement?.type === "vessel" && p.placement.vessel_id === v.id);
  return (
    <Link to={`/vessels/${v.id}`} className="place-card">
      <span className="place-card-pic">
        {here.length === 0 ? (
          <span className="place-card-pic-empty">
            <Icon name={VESSEL_ICON[v.kind]} size={28} />
          </span>
        ) : here.length === 1 ? (
          <span className="place-card-icons-one">
            <PlantIcon icon={iconOf(here[0]!.species.id)} photoUrl={here[0]!.photo_thumb} label={here[0]!.name} />
          </span>
        ) : (
          <span className="place-card-icons">
            {here.slice(0, 4).map((p) => (
              <PlantIcon key={p.id} icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />
            ))}
          </span>
        )}
      </span>
      <span className="place-card-text">
        <span className="place-card-name">
          <b>{v.name}</b>
          <span className="badge badge-plain">{strings.places.vesselTag}</span>
          <HeatedBadge heated={v.heated} />
        </span>
        <span className="ellipsis muted">
          {strings.propagation.kinds[v.kind]} · {strings.propagation.media[v.medium]}
        </span>
        <span className="ellipsis muted tabular">
          {strings.places.vesselCount(v.plant_count - v.display_count, v.active_batches, v.display_count)}
        </span>
        <span className={`place-card-status tone-${st.tone}`}>{st.text}</span>
      </span>
    </Link>
  );
}

function AddRoomForm({ initial, error, onSave }: { initial: string; error: unknown; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  return (
    <>
      <TextField label={strings.places.roomName} required value={name} onChange={setName} />
      {error != null && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      <SheetFooter>
        <button type="button" className="button-main" disabled={!name.trim()} onClick={() => onSave(name.trim())}>
          {strings.places.saveRoom}
        </button>
      </SheetFooter>
    </>
  );
}

/** Search shows once there is enough to search through. */
const SEARCH_FROM = 4;

/** Rooms, areas, systems and trays matching the typed words, by name or other name (the Plants list's field and the same helper as Search). */
function PlaceResults({ q, hits }: { q: string; hits: ReturnType<typeof searchAll>["places"] }) {
  if (hits.length === 0) return <p className="muted">{strings.places.noMatch(q)}</p>;
  return (
    <div className="search-group" role="list" aria-label={strings.places.search}>
      {hits.map((h) => (
        <Link key={h.to} to={h.to} role="listitem" className="search-hit">
          <span className="search-hit-main">
            <b className="ellipsis">{h.title}</b>
            <span className="muted small ellipsis">{h.sub}</span>
            {h.also && <span className="search-also muted small ellipsis">{strings.search.alsoCalled(h.also)}</span>}
          </span>
          <Icon name="forward" size={15} />
        </Link>
      ))}
    </div>
  );
}

/** One panel per room with its systems and vessels as uniform cards (UI design §11.5). */
export function Places() {
  const wide = useWide();
  const locations = useLocations();
  const systems = useSystems();
  const vessels = useVessels();
  const areas = useAreas();
  const plants = usePlants();
  const iconOf = useSpeciesIcons();
  const care = useCareSummary();
  const safety = useSafety();
  const maintSystemIds = new Set(
    (safety.data?.probes ?? [])
      .filter((p) => p.maintenance_until && p.target?.type === "system")
      .map((p) => p.target!.id),
  );
  const [adding, setAdding] = useState(false);
  const [addingProduct, setAddingProduct] = useState(false);
  // The tab lives in the URL so back, links and reloads keep it.
  const [params, setParams] = useSearchParams();
  const extras = useExtras();
  const { supplies } = extras;
  const shelf = supplies && params.get("tab") === "shelf";
  const create = useSingleFlight(useCreateLocation());
  const [draft, setDraft] = useState<{ name: string; error: unknown }>({ name: "", error: null });
  // Instant save (UI design §11.4): the sheet closes and the room shows at once; a refusal reopens the sheet with the name and the reason.
  const saveRoom = (name: string) => {
    setAdding(false);
    setDraft({ name: "", error: null });
    create.mutate(
      { name },
      {
        onError: (error) => {
          setDraft({ name, error });
          setAdding(true);
        },
      },
    );
  };
  const liveSystems = systems.data?.filter((s) => s.status !== "retired") ?? [];
  const liveVessels = vessels.data?.filter((v) => v.status === "active") ?? [];
  const alive = plants.data?.filter((p) => p.status === "alive") ?? [];
  const rooms = locations.data ?? [];
  const [query, setQuery] = useState("");
  const canSearch = rooms.length + (areas.data?.length ?? 0) + liveSystems.length + liveVessels.length >= SEARCH_FROM;
  const searching = canSearch && query.trim() !== "";
  const found = searching
    ? searchAll(
        query,
        {
          plants: [],
          locations: rooms,
          areas: areas.data ?? [],
          systems: liveSystems,
          vessels: liveVessels,
          speciesName: () => "",
        },
        Number.POSITIVE_INFINITY,
      ).places
    : [];
  const addLabel = shelf ? strings.gear.shelf.add : strings.places.addRoom;
  const summary = wide
    ? strings.places.summary(
        rooms.length,
        liveSystems.length,
        liveVessels.length,
        alive.length,
        liveSystems.filter((s) => s.type === "soil_pot").length,
      )
    : strings.places.summaryShort(rooms.length, alive.length);

  return (
    <section className="page stack">
      <header className="page-head tab-head">
        <div className="page-head-main">
          <h1>{strings.pages.places}</h1>
          {shelf ? (
            <ShelfSummary />
          ) : (
            locations.data && (
              <p
                className={
                  rooms.length + liveSystems.length + liveVessels.length + alive.length ? "muted" : "muted zero-line"
                }
              >
                {summary}
              </p>
            )
          )}
        </div>
        {wide ? (
          <button
            type="button"
            className="button-outline"
            onClick={() => (shelf ? setAddingProduct(true) : setAdding(true))}
          >
            <Icon name="plus" size={18} />
            {addLabel}
          </button>
        ) : (
          <div className="today-head-actions">
            <button
              type="button"
              className="square-button"
              aria-label={addLabel}
              onClick={() => (shelf ? setAddingProduct(true) : setAdding(true))}
            >
              <Icon name="plus" size={20} />
            </button>
            <PhoneSafetyLink />
            <MoreButton />
          </div>
        )}
      </header>
      {shown(extras, "supplies") && (
        <Segmented
          label={strings.gear.shelf.tabsLabel}
          value={shelf ? "shelf" : "rooms"}
          options={[
            { value: "rooms", label: strings.gear.shelf.tabs.rooms },
            { value: "shelf", label: strings.gear.shelf.tabs.shelf },
          ]}
          onChange={(t) => setParams(t === "shelf" ? { tab: "shelf" } : {}, { replace: true })}
        />
      )}
      {shelf && <ShelfTab />}
      {!shelf && canSearch && (
        <div className="plants-toolbar">
          <div className="search-field">
            <Icon name="search" size={17} />
            <input
              type="search"
              className="search-input"
              placeholder={strings.places.search}
              aria-label={strings.places.search}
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
      )}
      {!shelf && searching && <PlaceResults q={query.trim()} hits={found} />}
      {!shelf && !searching && (
        <>
          {locations.error && <p className="form-error">{loadErrorText(locations.error)}</p>}
          {!locations.data && !locations.error && <Skeleton kind="cards" rows={3} />}
          {locations.data?.length === 0 && (
            <EmptyBox text={strings.places.noRooms} link={strings.places.addRoom} onAdd={() => setAdding(true)} />
          )}
          <div className="stack stagger">
            {rooms.map((l, i) => {
              const sys = liveSystems.filter((s) => s.location_id === l.id);
              const ves = liveVessels.filter((v) => v.location_id === l.id);
              const inRoom = alive.filter((p) => p.placement?.location_id === l.id).length;
              const pending = l.id.startsWith("pending:");
              return (
                <div key={l.id} style={{ "--i": i } as CSSProperties}>
                  <Panel
                    label={l.name}
                    title={
                      pending ? (
                        <span className="panel-name">{l.name}</span>
                      ) : (
                        <Link to={`/places/${l.id}`} className="panel-name">
                          {l.name}
                          <Icon name="forward" size={18} />
                        </Link>
                      )
                    }
                    meta={strings.places.roomMeta(
                      sys.length,
                      ves.length,
                      inRoom,
                      (areas.data ?? []).filter((a) => a.location_id === l.id).length,
                      sys.filter((s) => s.type === "soil_pot").length,
                    )}
                    action={
                      !pending && (
                        <Link to={`/systems/new?location_id=${l.id}`} className="text-button">
                          <Icon name="plus" size={16} />
                          {strings.places.addSystem}
                        </Link>
                      )
                    }
                  >
                    {sys.length + ves.length === 0 ? (
                      <div className="empty-box">
                        <Icon name="places" size={26} />
                        <span>{strings.places.emptyRoom}</span>
                      </div>
                    ) : (
                      <div className="place-cards">
                        {sys.map((s) => (
                          <PlaceCard
                            key={s.id}
                            s={s}
                            plants={plants.data}
                            iconOf={iconOf}
                            sum={care.data?.[`system:${s.id}`]}
                            maintActive={maintSystemIds.has(s.id)}
                          />
                        ))}
                        {ves.map((v) => (
                          <VesselCard
                            key={v.id}
                            v={v}
                            plants={plants.data}
                            iconOf={iconOf}
                            sum={care.data?.[`vessel:${v.id}`]}
                          />
                        ))}
                      </div>
                    )}
                  </Panel>
                </div>
              );
            })}
          </div>
        </>
      )}
      <Sheet open={addingProduct} title={strings.gear.form.addTitle} onClose={() => setAddingProduct(false)}>
        {addingProduct && (
          <ProductForm
            onDone={() => setAddingProduct(false)}
            renderLayout={(body, footer) => (
              <>
                {body}
                <SheetFooter>{footer}</SheetFooter>
              </>
            )}
          />
        )}
      </Sheet>
      <Sheet
        open={adding}
        title={strings.places.addRoom}
        onClose={() => {
          setAdding(false);
          setDraft({ name: "", error: null });
        }}
      >
        {adding && <AddRoomForm initial={draft.name} error={draft.error} onSave={saveRoom} />}
      </Sheet>
    </section>
  );
}
