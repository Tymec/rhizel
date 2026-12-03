import {
  type BatchView,
  daysBetween,
  VESSEL_KINDS,
  VESSEL_MEDIA,
  type VesselKind,
  type VesselMedium,
} from "@rhizel/shared";
import { type CSSProperties, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { type CareSummary, useCareSummary } from "../api/careQueries";
import { usePackets } from "../api/packetQueries";
import { useBatches, useCreateVessel } from "../api/propagationQueries";
import { useLocations, usePlants, useSpeciesIcons, useSpeciesList, useVessels } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { useWishes } from "../api/wishQueries";
import { BatchSheet } from "../components/BatchParts";
import { PhoneSafetyLink, PhoneSettingsLink } from "../components/BottomNav";
import { kindLabel, useDaysSince, useToday } from "../components/care/careWords";
import { SelectField, TextField } from "../components/fields";
import { Icon, type IconName } from "../components/icons";
import { Badge, EmptyBox, Panel, Segmented } from "../components/kit";
import { PacketSheet } from "../components/PacketParts";
import { PlantIcon } from "../components/PlantIcon";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { WishForm } from "../components/WishForm";
import { strings } from "../strings";
import { useWide } from "../useWide";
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
  const daysSince = useDaysSince();
  const [archived, setArchived] = useState(false);
  // The tab lives in the URL so back, links and reloads keep it (design: seed stash).
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  const seeds = tab === "seeds";
  const wishlist = tab === "wishlist";
  // Only the wishlist tab says how many wishes there are.
  const wishes = useWishes({ include_got: true }, wishlist);
  const packets = usePackets();
  const vessels = useVessels(archived ? { include_archived: "true" } : {});
  const locations = useLocations();
  const batches = useBatches({ status: "active" });
  const plants = usePlants();
  const species = useSpeciesList();
  const iconOf = useSpeciesIcons();
  const wide = useWide();
  const summary = useCareSummary();
  const [sheet, setSheet] = useState<
    { kind: "vessel" } | { kind: "packet" } | { kind: "batch"; vesselId: string } | { kind: "wish" } | null
  >(null);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const rooms = locations.data ?? [];
  const ordered = rooms.flatMap((l) =>
    (vessels.data ?? []).filter((v) => v.location_id === l.id).map((v) => ({ v, room: l.name })),
  );
  const young = (plants.data ?? []).filter((p) => p.status === "alive" && p.placement?.type === "vessel");
  const active = vessels.data?.filter((v) => v.status === "active") ?? [];
  const addKind = wishlist ? "wish" : seeds ? "packet" : "vessel";
  const addLabel = wishlist ? strings.wishes.add : seeds ? strings.packets.addPacket : strings.propagation.addVessel;

  const tabControl = (
    <Segmented
      label={strings.packets.tabsLabel}
      value={wishlist ? "wishlist" : seeds ? "seeds" : "vessels"}
      options={[
        { value: "vessels", label: strings.packets.tabs.vessels },
        { value: "seeds", label: strings.packets.tabs.seeds },
        { value: "wishlist", label: strings.wishes.tab },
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
            <PhoneSettingsLink />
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
          {(!vessels.data || !locations.data) && !vessels.error && !locations.error && (
            <Skeleton kind="cards" rows={2} />
          )}
          {vessels.data && locations.data && vessels.data.length === 0 && (
            <EmptyBox icon="propagate" text={strings.propagation.none} />
          )}
          <div className="vessel-panels stagger masonry">
            {ordered.map(({ v, room }, i) => {
              const vb = batches.data?.filter((b) => b.vessel_id === v.id) ?? [];
              const vp = young.filter((p) => p.placement?.type === "vessel" && p.placement.vessel_id === v.id);
              const isActive = v.status === "active";
              return (
                <div
                  key={v.id}
                  className={isActive ? undefined : "vessel-archived"}
                  style={{ "--i": i } as CSSProperties}
                >
                  <Panel
                    label={v.name}
                    title={
                      <Link to={`/vessels/${v.id}`} className="vessel-head">
                        <span className="vessel-tile">
                          <Icon name={VESSEL_ICON[v.kind]} size={24} />
                        </span>
                        <span className="vessel-head-text">
                          <b>{v.name}</b>
                          <small className="muted">
                            {strings.propagation.vesselMeta(
                              room,
                              strings.propagation.kinds[v.kind],
                              strings.propagation.media[v.medium],
                            )}
                          </small>
                          <CarePill sum={summary.data?.[`vessel:${v.id}`]} />
                        </span>
                      </Link>
                    }
                    action={
                      isActive && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setSheet({ kind: "batch", vesselId: v.id })}
                        >
                          <Icon name="plus" size={16} />
                          {strings.propagation.newBatch}
                        </button>
                      )
                    }
                  >
                    {!isActive && <p className="muted small">{strings.propagation.archived}</p>}
                    {vb.map((b) => (
                      <BatchCard key={b.id} b={b} common={common(b.species_id)} />
                    ))}
                    {vp.length > 0 && (
                      <div className="young-row">
                        {vp.slice(0, 8).map((p) => (
                          <Link
                            key={p.id}
                            to={`/plants/${p.id}`}
                            aria-label={p.name}
                            title={p.name}
                            className="young-tile"
                          >
                            <PlantIcon icon={iconOf(p.species.id)} photoUrl={p.photo_thumb} label={p.name} />
                          </Link>
                        ))}
                        <span className="muted small">
                          {vp.length === 1
                            ? strings.propagation.oneYoung(vp[0]!.name, daysSince(vp[0]!.acquired_at))
                            : strings.propagation.youngPlants(vp.length)}
                        </span>
                      </div>
                    )}
                    {isActive && vb.length + vp.length === 0 && (
                      <p className="muted small">{strings.propagation.emptyVessel}</p>
                    )}
                  </Panel>
                </div>
              );
            })}
          </div>
          <button type="button" className="link-button" onClick={() => setArchived((a) => !a)}>
            {archived ? strings.propagation.hideArchived : strings.propagation.showArchived}
          </button>
        </>
      )}
      <PacketSheet open={sheet?.kind === "packet"} title={strings.packets.addTitle} onClose={() => setSheet(null)} />
      <Sheet open={sheet?.kind === "wish"} title={strings.wishes.addTitle} onClose={() => setSheet(null)}>
        {sheet?.kind === "wish" && <WishForm onDone={() => setSheet(null)} />}
      </Sheet>
      <VesselSheet open={sheet?.kind === "vessel"} onClose={() => setSheet(null)} />
      <BatchSheet
        open={sheet?.kind === "batch"}
        sub={sheet?.kind === "batch" ? vessels.data?.find((v) => v.id === sheet.vesselId)?.name : undefined}
        vessels={active}
        vesselId={sheet?.kind === "batch" ? sheet.vesselId : undefined}
        onClose={() => setSheet(null)}
      />
    </section>
  );
}

function VesselSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <VesselForm onDone={onClose} />;
}

function VesselForm({ onDone }: { onDone: () => void }) {
  const create = useSingleFlight(useCreateVessel());
  const locations = useLocations();
  const toast = useToast();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<VesselKind>("cube_tray");
  const [medium, setMedium] = useState<VesselMedium>("rockwool");
  const [room, setRoom] = useState("");
  const locationId = room || locations.data?.[0]?.id || "";
  const footer = (
    <button
      type="button"
      className="button-main"
      disabled={!name.trim() || !locationId || create.isPending}
      onClick={() =>
        create.mutate(
          { name: name.trim(), kind, medium, location_id: locationId },
          {
            onSuccess: () => {
              onDone();
              toast.show(strings.propagation.saveVessel);
            },
          },
        )
      }
    >
      {strings.propagation.saveVessel}
    </button>
  );
  return (
    <Sheet open title={strings.propagation.addVesselTitle} onClose={onDone} footer={footer}>
      <TextField label={strings.propagation.vesselName} required value={name} onChange={setName} />
      <SelectField label={strings.propagation.room} required value={locationId} onChange={setRoom}>
        {locations.data?.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </SelectField>
      <div className="form-grid-2">
        <SelectField label={strings.propagation.vesselKind} value={kind} onChange={(v) => setKind(v as VesselKind)}>
          {VESSEL_KINDS.map((k) => (
            <option key={k} value={k}>
              {strings.propagation.kinds[k]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={strings.propagation.vesselMedium}
          value={medium}
          onChange={(v) => setMedium(v as VesselMedium)}
        >
          {VESSEL_MEDIA.map((m) => (
            <option key={m} value={m}>
              {strings.propagation.media[m]}
            </option>
          ))}
        </SelectField>
      </div>
      {create.error && (
        <p className="form-error" role="alert">
          {errorText(create.error)}
        </p>
      )}
    </Sheet>
  );
}
