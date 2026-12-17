import { type BatchView, daysBetween, type VesselKind } from "@rhizel/shared";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useAreas } from "../api/areaQueries";
import { type CareSummary, useCareSummary } from "../api/careQueries";
import { usePackets } from "../api/packetQueries";
import { useBatches } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesList, useVessels } from "../api/queries";
import { useWishes } from "../api/wishQueries";
import { ActionMenu } from "../components/ActionMenu";
import { AreaKindIcon } from "../components/areas/AreaKindIcon";
import { BatchSheet } from "../components/BatchParts";
import { PhoneSafetyLink } from "../components/BottomNav";
import { kindLabel, useDaysSince, useToday } from "../components/care/careWords";
import { HeatedBadge } from "../components/HeatedBadge";
import { Icon, type IconName } from "../components/icons";
import { Badge, EmptyBox, Panel, Row, Segmented } from "../components/kit";
import { MoreButton } from "../components/MoreButton";
import { PacketSheet } from "../components/PacketParts";
import { loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { VesselSheet } from "../components/VesselSheet";
import { WishForm } from "../components/WishForm";
import { shown, useExtras } from "../extras";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { vesselGroups } from "./propagation/vesselGroups";
import { SeedsTab } from "./SeedsTab";
import { WishlistTab } from "./WishlistTab";

export const VESSEL_ICON: Record<VesselKind, IconName> = {
  cube_tray: "tray",
  jar: "jar",
  glass: "glass",
  vase: "glass",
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
        <b>{[common, b.cultivar].filter(Boolean).join(" · ")}</b>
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

/** The vessel's next care as a pill (UI design §11.6): "Mist today" amber, "Mist in 3 d" green. */
function CarePill({ sum }: { sum: CareSummary[string] | undefined }) {
  const today = useToday();
  const w = sum?.worst;
  if (!w || w.state === "none") return null;
  const text = strings.care.pill(kindLabel(w.kind, w.text), daysBetween(today, w.due));
  return (
    <Badge tone={w.state === "overdue" ? "warn" : "ok"} title={text}>
      {text}
    </Badge>
  );
}

/** One panel per vessel, in room order (UI design §11.6). */
export function Propagation() {
  // The tab lives in the URL so back, links and reloads keep it (design: seed stash).
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  const seeds = tab === "seeds";
  const extras = useExtras();
  const { supplies } = extras;
  const wishlist = supplies && tab === "wishlist";
  // Only the wishlist tab says how many wishes there are.
  const wishes = useWishes({ include_got: true }, wishlist);
  const packets = usePackets();
  // Archived ones come too: they fold into one row at the end, the rest are grouped by room and area.
  const vessels = useVessels({ include_archived: "true" });
  const areas = useAreas();
  const locations = useLocations();
  const batches = useBatches({ status: "active" });
  const plants = usePlants();
  const species = useSpeciesList();
  const wide = useWide();
  const summary = useCareSummary();
  const [sheet, setSheet] = useState<
    { kind: "vessel" } | { kind: "packet" } | { kind: "batch" } | { kind: "wish" } | { kind: "add" } | null
  >(null);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const rooms = locations.data ?? [];
  const young = (plants.data ?? []).filter((p) => p.status === "alive" && p.placement?.type === "vessel");
  const active = vessels.data?.filter((v) => v.status === "active") ?? [];
  const retired = vessels.data?.filter((v) => v.status !== "active") ?? [];
  // Areas decide the groups: wait for them (a failed load just means no groups by area).
  const ready = Boolean(vessels.data && locations.data && (areas.data || areas.isError));
  const groups = vesselGroups(rooms, areas.data ?? [], active);
  const roomName = (id: string) => rooms.find((r) => r.id === id)?.name ?? "";
  // The Vessels tab's Add is a small menu; Seeds and Wishlist add straight away.
  const addKind = wishlist ? "wish" : seeds ? "packet" : "add";
  const addLabel = wishlist ? strings.wishes.add : seeds ? strings.packets.addPacket : strings.propagation.addVessel;

  const tabControl = (
    <Segmented
      label={strings.packets.tabsLabel}
      value={wishlist ? "wishlist" : seeds ? "seeds" : "vessels"}
      options={[
        { value: "vessels", label: strings.packets.tabs.vessels },
        { value: "seeds", label: strings.packets.tabs.seeds },
        ...(shown(extras, "supplies") ? [{ value: "wishlist", label: strings.wishes.tab }] : []),
      ]}
      onChange={(t) => setParams(t === "vessels" ? {} : { tab: t }, { replace: true })}
    />
  );

  return (
    <section className="page page-propagate stack">
      <header className="page-head tab-head">
        <div className="page-head-main">
          <h1>{strings.pages.propagation}</h1>
          {wishlist
            ? wishes.data && (
                <p className={wishes.data.some((w) => !w.got_at) ? "muted" : "muted zero-line"}>
                  {strings.wishes.summary(
                    wishes.data.filter((w) => !w.got_at).length,
                    wishes.data.filter((w) => !w.got_at && w.ready).length,
                  )}
                </p>
              )
            : seeds
              ? packets.data && (
                  <p className={packets.data.length ? "muted" : "muted zero-line"}>
                    {strings.packets.summary(
                      packets.data.length,
                      packets.data.filter((p) => p.hint === "sow_soon").length,
                    )}
                  </p>
                )
              : vessels.data && (
                  <p
                    className={active.length + (batches.data?.length ?? 0) + young.length ? "muted" : "muted zero-line"}
                  >
                    {strings.propagation.summary(active.length, batches.data?.length ?? 0, young.length)}
                  </p>
                )}
        </div>
        {wide ? (
          <div className="page-head-actions">
            {tabControl}
            <button type="button" className="button-outline" onClick={() => setSheet({ kind: addKind })}>
              <Icon name="plus" size={18} />
              {addLabel}
            </button>
          </div>
        ) : (
          <div className="today-head-actions">
            <button
              type="button"
              className="square-button"
              aria-label={addLabel}
              onClick={() => setSheet({ kind: addKind })}
            >
              <Icon name="plus" size={20} />
            </button>
            <PhoneSafetyLink />
            <MoreButton />
          </div>
        )}
      </header>
      {!wide && tabControl}
      {seeds && <SeedsTab />}
      {wishlist && <WishlistTab />}
      {!seeds && !wishlist && (
        <>
          {(vessels.error ?? locations.error) && (
            <p className="form-error">{loadErrorText(vessels.error ?? locations.error)}</p>
          )}
          {!ready && !vessels.error && !locations.error && <Skeleton kind="cards" rows={2} />}
          {ready && vessels.data?.length === 0 && <EmptyBox icon="propagate" text={strings.propagation.none} />}
          <div className="vessel-groups">
            {groups.map((g) => (
              <section
                key={g.key}
                className="vessel-group"
                aria-label={g.area ? `${g.room.name} · ${g.area.name}` : g.room.name}
              >
                <h2 className="vessel-group-h">
                  {g.area && <AreaKindIcon kind={g.area.kind} size={16} />}
                  {g.area ? `${g.room.name} · ${g.area.name}` : g.room.name}
                </h2>
                {g.vessels.map((v) => {
                  const vb = batches.data?.filter((b) => b.vessel_id === v.id) ?? [];
                  return (
                    <Panel
                      key={v.id}
                      label={v.name}
                      title={
                        <Link to={`/vessels/${v.id}`} className="vessel-head">
                          <span className="vessel-tile">
                            <Icon name={VESSEL_ICON[v.kind]} size={24} />
                          </span>
                          <span className="vessel-head-text">
                            <b>{v.name}</b>
                            <small className="muted">
                              {strings.propagation.vesselLine(
                                strings.propagation.kinds[v.kind],
                                strings.propagation.media[v.medium],
                                v.plant_count - v.display_count,
                                vb.length,
                              )}
                            </small>
                            <HeatedBadge heated={v.heated} />
                            <CarePill sum={summary.data?.[`vessel:${v.id}`]} />
                          </span>
                        </Link>
                      }
                    >
                      {vb.map((b) => (
                        <BatchCard key={b.id} b={b} common={common(b.species_id)} />
                      ))}
                    </Panel>
                  );
                })}
              </section>
            ))}
          </div>
          {retired.length > 0 && (
            <details className="gear-stopped vessel-archived-fold">
              <summary>
                <span>{strings.propagation.archivedFold(retired.length)}</span>
                <Icon name="down" size={16} />
              </summary>
              <div className="gear-stopped-body">
                {retired.map((v) => (
                  <Row
                    key={v.id}
                    to={`/vessels/${v.id}`}
                    dim
                    title={v.name}
                    sub={strings.propagation.archivedLine(strings.propagation.kinds[v.kind], roomName(v.location_id))}
                    chevron
                  />
                ))}
              </div>
            </details>
          )}
        </>
      )}
      <PacketSheet open={sheet?.kind === "packet"} title={strings.packets.addTitle} onClose={() => setSheet(null)} />
      <Sheet open={sheet?.kind === "wish"} title={strings.wishes.addTitle} onClose={() => setSheet(null)}>
        {sheet?.kind === "wish" && <WishForm onDone={() => setSheet(null)} />}
      </Sheet>
      <VesselSheet open={sheet?.kind === "vessel"} onClose={() => setSheet(null)} />
      <BatchSheet open={sheet?.kind === "batch"} vessels={active} onClose={() => setSheet(null)} />
      <ActionMenu
        open={sheet?.kind === "add"}
        title={strings.propagation.addMenuTitle}
        onClose={() => setSheet(null)}
        items={[
          { key: "vessel", label: strings.propagation.addVesselItem, onSelect: () => setSheet({ kind: "vessel" }) },
          ...(active.length > 0
            ? [{ key: "batch", label: strings.propagation.addBatchItem, onSelect: () => setSheet({ kind: "batch" }) }]
            : []),
        ]}
      />
    </section>
  );
}
