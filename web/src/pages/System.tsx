import { type SystemView, siteKeys, siteLabel, type TargetMetric } from "@rhizel/shared";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useScopeTimeline, useSettings, useSystemTargets } from "../api/careQueries";
import { useSystemNodes } from "../api/nodeQueries";
import { usePlacePlant } from "../api/plantQueries";
import {
  useChangeLayout,
  useLeakTest,
  useLocation,
  useLocations,
  usePatchSystem,
  usePlants,
  useRetireSystem,
  useSpeciesIcons,
  useSystem,
} from "../api/queries";
import { useSafety } from "../api/safetyQueries";
import { useSingleFlight } from "../api/singleFlight";
import { areaHref, areaPatch } from "../areas";
import { AreaSelect } from "../components/areas/AreaSelect";
import { ThingCameras } from "../components/cameras/ThingCameras";
import { CareTiles } from "../components/care/CareTiles";
import { ReadingsCard } from "../components/care/ReadingsCard";
import { RemindersList } from "../components/care/RemindersList";
import { ScopeHistory } from "../components/care/ScopeHistory";
import { MoneyCard } from "../components/costs/MoneyCard";
import { ValueChips } from "../components/external/ValueChips";
import { SelectField, TextArea, TextField } from "../components/fields";
import { AffectsCard } from "../components/gear/AffectsCard";
import { GearRow, shownGear } from "../components/gear/GearRow";
import { GuidesRow } from "../components/guides/GuidesRow";
import { Icon } from "../components/icons";
import { TopBar } from "../components/kit";
import { LidMap, occupantsBySite } from "../components/LidMap";
import { useLogLight } from "../components/light/useLogLight";
import { SystemNodes } from "../components/nodes/NodeCard";
import { OtherNames } from "../components/OtherNames";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { photosOfTimeline } from "../components/photos/PhotoViewerSheet";
import { errorText, loadErrorText, SaveForm } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { Switch } from "../components/Switch";
import { MaintenanceSheet, type MaintenanceTarget } from "../components/safety/MaintenanceSheet";
import { formatCountdown, useNowMs } from "../components/safety/timeFormat";
import { AlertBanners } from "../components/sensors/AlertBanner";
import { ChartSheet } from "../components/sensors/ChartSheet";
import { ChartView } from "../components/sensors/ChartView";
import { TargetsCard } from "../components/sensors/TargetsCard";
import { FitErrors, fitErrors, LayoutFields, layoutDraft, toLayout } from "../components/systemForm";
import { aliasesChanged } from "../lib/aliases";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { AddPlantSheet } from "./AddPlant";

type Panel = "edit" | "layout" | "risk" | "retire";

export function System() {
  const { id = "" } = useParams();
  const wide = useWide();
  const system = useSystem(id);
  const plants = usePlants({ system_id: id });
  const nodes = useSystemNodes(wide && system.data ? id : "");
  const safety = useSafety();
  const [maintTarget, setMaintTarget] = useState<MaintenanceTarget | null>(null);
  const iconOf = useSpeciesIcons();
  const [menu, setMenu] = useState(false);
  const lightLog = useLogLight();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const [newAtSite, setNewAtSite] = useState<{ id: string; label: string } | null>(null);
  const [chart, setChart] = useState<TargetMetric | null>(null);
  const pick = (m: TargetMetric) => setChart((c) => (wide && c === m ? null : m));
  const room = useLocation(system.data?.location_id ?? "");
  const timeline = useScopeTimeline({ type: "system", id });
  const coveringProbe =
    safety.data?.probes.find((p) => p.target?.type === "system" && p.target.id === id && p.can_mute) ?? null;
  const coveringNode = coveringProbe
    ? ([...(safety.data?.racks.flatMap((r) => r.nodes) ?? []), ...(safety.data?.unassigned_nodes ?? [])].find(
        (n) => n.id === coveringProbe.node_id,
      ) ?? null)
    : null;
  const nowMs = useNowMs(Boolean(coveringProbe?.maintenance_until));
  if (!system.data)
    return system.error ? <p className="page muted">{loadErrorText(system.error)}</p> : <Skeleton kind="page" />;
  const s = system.data;
  const careScope = { type: "system" as const, id: s.id };
  const photoStrip = (
    <>
      <ThingCameras type="system" id={s.id} />
      <PhotoStrip
        photos={photosOfTimeline(timeline.data)}
        error={timeline.error}
        ownerName={s.name}
        gallery={`system=${s.id}`}
        add={{ ownerType: "system", ownerId: s.id }}
      />
    </>
  );
  const retired = s.status === "retired";
  const volume = s.reservoir?.volume_l ?? s.container?.volume_l;
  const riskApplies = !(s.water_risk_override === null && s.water_risk !== "none");
  const open = (p: Panel) => {
    setMenu(false);
    setPanel(p);
  };
  const close = () => setPanel(null);
  const titles: Record<Panel, string> = {
    edit: strings.system.edit,
    layout: strings.layout.change,
    risk: s.water_risk_override === null ? strings.risk.treatHigher : strings.risk.clearOverride,
    retire: strings.retire.action,
  };
  const hasReadings = s.type !== "soil_pot";
  const hasNodes = (nodes.data?.length ?? 0) > 0;
  const activeSiteKeys = s.sites.filter((x) => x.status === "active").map((x) => x.site_key);
  const occupants = occupantsBySite(plants.data, s.id, iconOf);
  const usedSpots = activeSiteKeys.filter((k) => occupants[k]?.length).length;
  const spotsSection = (
    <section className="stack-tight" aria-label={strings.system.spots}>
      <div className="section-h">
        <h2>{strings.system.spots}</h2>
        <span className="muted small tabular">{strings.lid.used(usedSpots, activeSiteKeys.length)}</span>
      </div>
      <LidMap
        layout={s.layout}
        keys={activeSiteKeys}
        occupants={occupants}
        size="full"
        hideCaption
        onEmpty={retired ? undefined : setSpot}
      />
      {usedSpots > 0 && activeSiteKeys.length <= 4 && (
        <div className="kit-card">
          {activeSiteKeys.flatMap((k) =>
            (occupants[k] ?? []).map((o) => (
              <Link key={o.id} to={`/plants/${o.id}`} className="kit-row">
                <span className="kit-row-main kit-row-title ellipsis">{o.name}</span>
                <span className="muted small">{siteLabel(s.layout, k)}</span>
                <Icon name="forward" size={16} className="kit-row-chevron" />
              </Link>
            )),
          )}
        </div>
      )}
    </section>
  );
  const careSection = !retired && (
    <section className="stack-tight" aria-label={strings.care.title}>
      <div className="section-h">
        <h2>{strings.care.title}</h2>
      </div>
      <CareTiles scope={careScope} />
    </section>
  );

  const guides = <GuidesRow type="system" id={s.id} name={s.name} />;
  return (
    <section className="page stack">
      <TopBar
        backTo="/places"
        backLabel={strings.pages.places}
        title={s.name}
        menu={
          !retired && (
            <button
              type="button"
              className="icon-button"
              aria-label={strings.system.menu}
              onClick={() => setMenu(true)}
            >
              <Icon name="more" />
            </button>
          )
        }
      />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{s.name}</h1>
          <p className="muted">
            {[strings.systemTypes[s.type], volume ? strings.places.litres(volume) : null, room.data?.name]
              .filter(Boolean)
              .join(" · ")}
            {s.area_id && s.area_name && (
              <>
                {" · "}
                <Link to={areaHref(s.location_id, s.area_id)} className="area-link">
                  {s.area_name}
                </Link>
              </>
            )}
          </p>
          {shownGear(s, "page").length > 0 && (
            <p className="page-head-badges">
              <GearRow thing={s} scope="page" opens />
            </p>
          )}
          <p className="page-head-badges">
            <ValueChips type="system" id={s.id} name={s.name} />
          </p>
        </div>
        {!retired && coveringProbe && coveringNode && coveringNode.liveness === "online" && (
          <div className="page-head-actions">
            <button
              type="button"
              className={`button-outline safety-sys-maint tabular ${coveringProbe.maintenance_until ? "safety-btn-warn" : ""}`}
              onClick={() =>
                setMaintTarget({
                  node: coveringNode,
                  probes: (safety.data?.probes ?? []).filter((p) => p.node_id === coveringNode.id),
                  initialScope: coveringProbe.entity_id,
                })
              }
            >
              <Icon name="shield" size={15} />
              {coveringProbe.maintenance_until
                ? strings.safety.maintCountdown(formatCountdown(coveringProbe.maintenance_until, nowMs))
                : strings.safety.maintenanceAction}
            </button>
          </div>
        )}
      </header>
      <MaintenanceSheet target={maintTarget} onClose={() => setMaintTarget(null)} />
      <div className="chips">
        <span
          className={`chip-pill ${s.status === "active" ? "chip-soft" : s.status === "commissioning" ? "chip-warn" : ""}`}
        >
          {strings.statuses[s.status]}
        </span>
        <span className="chip-pill">
          {strings.waterRisk.label}: {strings.waterRisk.levels[s.water_risk]}
        </span>
        {s.is_test && <span className="chip-pill chip-test">{strings.nodes.testBadge}</span>}
      </div>

      {!retired && <LeakTestCard s={s} />}
      {!retired && <AlertBanners systemId={s.id} />}

      {wide ? (
        hasReadings ? (
          <div className="stack">
            <div className="system-cols system-row">
              {spotsSection}
              <SystemReadings id={s.id} name={s.name} onPick={pick} picked={chart} />
            </div>
            {chart && <ChartPanel id={s.id} metric={chart} onClose={() => setChart(null)} />}
            {!retired && hasNodes && (
              <div className="system-cols">
                {careSection}
                <SystemNodes systemId={s.id} />
              </div>
            )}
            {!retired ? (
              <>
                <div className="system-cols">
                  <div className="stack">
                    {!hasNodes && careSection}
                    <TargetsCard systemId={s.id} />
                  </div>
                  <div className="stack">
                    <MoneyCard variant="place" scope={{ type: "system", id: s.id }} />
                    <AffectsCard
                      type="system"
                      id={s.id}
                      name={s.name}
                      locationId={s.location_id}
                      roomName={room.data?.name}
                      canAdd={!retired}
                    />
                  </div>
                </div>
                <div className="system-cols">
                  <div className="stack">
                    <RemindersList scope={careScope} />
                    {guides}
                  </div>
                  <div className="stack">
                    <ScopeHistory scope={{ type: "system", id: s.id, name: s.name }} />
                    {photoStrip}
                  </div>
                </div>
              </>
            ) : (
              <div className="system-cols">
                <div className="stack">
                  {hasNodes && <SystemNodes systemId={s.id} />}
                  <MoneyCard variant="place" scope={{ type: "system", id: s.id }} />
                  <AffectsCard
                    type="system"
                    id={s.id}
                    name={s.name}
                    locationId={s.location_id}
                    roomName={room.data?.name}
                    canAdd={!retired}
                  />
                  {guides}
                </div>
                <div className="stack">
                  <ScopeHistory scope={{ type: "system", id: s.id, name: s.name }} />
                  {photoStrip}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="system-cols">
            <div className="stack">
              {spotsSection}
              {careSection}
              {!retired && <RemindersList scope={careScope} />}
              {guides}
            </div>
            <div className="stack">
              <SystemNodes systemId={s.id} />
              <MoneyCard variant="place" scope={{ type: "system", id: s.id }} />
              <AffectsCard
                type="system"
                id={s.id}
                name={s.name}
                locationId={s.location_id}
                roomName={room.data?.name}
                canAdd={!retired}
              />
              <ScopeHistory scope={{ type: "system", id: s.id, name: s.name }} />
              {photoStrip}
            </div>
          </div>
        )
      ) : (
        <>
          {spotsSection}
          {careSection}
          {hasReadings && <SystemReadings id={s.id} name={s.name} onPick={pick} picked={null} />}
          {!retired && <TargetsCard systemId={s.id} />}
          <ChartSheet
            source={!wide && chart ? { system_id: s.id, metric: chart } : null}
            sub={s.name}
            onClose={() => setChart(null)}
          />
          <SystemNodes systemId={s.id} />
          <MoneyCard variant="place" scope={{ type: "system", id: s.id }} />
          <AffectsCard
            type="system"
            id={s.id}
            name={s.name}
            locationId={s.location_id}
            roomName={room.data?.name}
            canAdd={!retired}
          />
          {!retired && <RemindersList scope={careScope} />}
          <ScopeHistory scope={{ type: "system", id: s.id, name: s.name }} />
          {photoStrip}
          {guides}
        </>
      )}

      <Sheet
        open={spot !== null}
        title={strings.system.putHere}
        sub={spot ? siteLabel(s.layout, spot) || undefined : undefined}
        onClose={() => setSpot(null)}
      >
        {spot && (
          <PutHere
            s={s}
            siteKey={spot}
            onDone={() => setSpot(null)}
            onNewPlant={(siteId) => {
              const label = siteLabel(s.layout, spot);
              setSpot(null);
              setNewAtSite({ id: siteId, label: label ? `${s.name} · ${label}` : s.name });
            }}
          />
        )}
      </Sheet>
      <AddPlantSheet
        open={newAtSite !== null}
        siteId={newAtSite?.id}
        sub={newAtSite?.label}
        onClose={() => setNewAtSite(null)}
      />

      <Sheet open={menu} title={s.name} onClose={() => setMenu(false)}>
        <div className="menu-list">
          <button type="button" className="button-soft" onClick={() => open("edit")}>
            {titles.edit}
          </button>
          <button
            type="button"
            className="button-soft"
            onClick={() => {
              setMenu(false);
              lightLog.log({
                thing: { type: "system", id: s.id, name: s.name },
                area: s.area_id && s.area_name ? { id: s.area_id, name: s.area_name } : null,
              });
            }}
          >
            {strings.light.log}
          </button>
          <button type="button" className="button-soft" onClick={() => open("layout")}>
            {titles.layout}
          </button>
          {riskApplies && (
            <button type="button" className="button-soft" onClick={() => open("risk")}>
              {titles.risk}
            </button>
          )}
          <button type="button" className="button-soft" onClick={() => open("retire")}>
            {titles.retire}
          </button>
        </div>
      </Sheet>
      {lightLog.sheet}
      <Sheet open={panel !== null} title={panel ? titles[panel] : ""} onClose={close}>
        {panel === "edit" && <EditForm s={s} onDone={close} />}
        {panel === "layout" && <LayoutForm s={s} onDone={close} />}
        {panel === "risk" && <RiskForm s={s} onDone={close} />}
        {panel === "retire" && <RetireForm s={s} onDone={close} />}
      </Sheet>
    </section>
  );
}

/** The system's readings against its targets (07 §1a, M5a); a row opens its chart. */
function SystemReadings({
  id,
  name,
  onPick,
  picked,
}: {
  id: string;
  name: string;
  onPick: (m: TargetMetric) => void;
  picked: TargetMetric | null;
}) {
  const targets = useSystemTargets(id);
  return (
    <ReadingsCard
      scope={{ type: "system", id }}
      place={name}
      targets={targets.data ?? {}}
      onPick={onPick}
      picked={picked}
    />
  );
}

/** Wide screens: the picked value's chart as a panel under the readings (M5a design §4). */
function ChartPanel({ id, metric, onClose }: { id: string; metric: TargetMetric; onClose: () => void }) {
  return (
    <section className="stack-tight" aria-label={strings.chart.open(strings.chart.metric[metric])}>
      <div className="section-h">
        <h2>{strings.chart.metric[metric]}</h2>
        <button type="button" className="link-button" onClick={onClose}>
          {strings.chart.close}
        </button>
      </div>
      <div className="kit-card chart-panel">
        <ChartView source={{ system_id: id, metric }} height={300} />
      </div>
    </section>
  );
}

function LeakTestCard({ s }: { s: SystemView }) {
  const leakTest = useSingleFlight(useLeakTest(s.id));
  const [ownAlarm, setOwnAlarm] = useState(false);
  const needsAlarm = s.water_risk === "static" && !s.rack_id;

  if (s.status === "active" && s.leak_test?.stale) {
    return (
      <p className="card warning" role="status">
        {strings.leakTest.staleWarning}
      </p>
    );
  }
  if (s.status !== "commissioning" || s.water_risk !== "static") return null;

  return (
    <div className="card">
      <h2>{strings.leakTest.title}</h2>
      <p>{strings.leakTest.instructions}</p>
      {needsAlarm && (
        <label className="check">
          <input type="checkbox" checked={ownAlarm} onChange={(e) => setOwnAlarm(e.target.checked)} />
          <span>{strings.leakTest.ownAlarm}</span>
        </label>
      )}
      {leakTest.error && (
        <p className="form-error" role="alert">
          {errorText(leakTest.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        disabled={leakTest.isPending || (needsAlarm && !ownAlarm)}
        onClick={() => leakTest.mutate(needsAlarm ? { own_alarm: true } : {})}
      >
        {strings.leakTest.markPassed}
      </button>
    </div>
  );
}

// Exported for tests.
export function EditForm({ s, onDone }: { s: SystemView; onDone: () => void }) {
  const patch = usePatchSystem(s.id);
  const rooms = useLocations();
  // A test system takes simulated nodes; only offered in developer mode (or to turn it off again).
  const devMode = useSettings().data?.developer_mode ?? false;
  return (
    <SaveForm
      onSaved={onDone}
      key={`${s.name}|${s.notes ?? ""}|${s.location_id}|${s.area_id ?? ""}|${s.is_test}|${s.aliases.join("|")}`}
      initial={{
        name: s.name,
        notes: s.notes ?? "",
        room: s.location_id,
        area: s.area_id ?? "",
        test: s.is_test,
        aliases: s.aliases,
      }}
      canSubmit={(v) => v.name.trim() !== ""}
      onSave={(v) =>
        patch.mutateAsync({
          name: v.name.trim(),
          notes: v.notes.trim() || null,
          // A rack belongs to one room, so moving rooms takes the system out of its rack.
          ...(v.room !== s.location_id ? { location_id: v.room, rack_id: null } : {}),
          ...areaPatch(s, { location_id: v.room, area_id: v.area }),
          ...(v.test !== s.is_test ? { is_test: v.test } : {}),
          ...(aliasesChanged(s.aliases, v.aliases) ? { aliases: v.aliases } : {}),
        })
      }
      render={(v, set) => (
        <>
          <TextField label={strings.system.name} required value={v.name} onChange={(name) => set({ ...v, name })} />
          <div className="area-row">
            <SelectField
              label={strings.system.room}
              required
              value={v.room}
              // A room change leaves the old room's area behind.
              onChange={(room) => set({ ...v, room, area: "" })}
            >
              {(rooms.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
            <AreaSelect
              locationId={v.room}
              roomName={rooms.data?.find((r) => r.id === v.room)?.name ?? ""}
              value={v.area}
              onChange={(area) => set({ ...v, area })}
            />
          </div>
          <TextArea label={strings.system.notes} value={v.notes} onChange={(notes) => set({ ...v, notes })} />
          {(devMode || s.is_test) && (
            <div className="switch-row">
              <span className="switch-row-text">
                <b>{strings.nodes.testSystem}</b>
                <small className="muted">{strings.nodes.testSystemHint}</small>
              </span>
              <Switch label={strings.nodes.testSystem} on={v.test} onChange={(test) => set({ ...v, test })} />
            </div>
          )}
          <OtherNames value={v.aliases} onChange={(aliases) => set({ ...v, aliases })} ownName={v.name} />
        </>
      )}
    />
  );
}

/** v1 offers only "static" as an override; `active` comes with M7. */
function RiskForm({ s, onDone }: { s: SystemView; onDone: () => void }) {
  const patch = usePatchSystem(s.id);
  const raising = s.water_risk_override === null;
  return (
    <div className="stack">
      <p className="muted small">{strings.risk.treatHigherHint}</p>
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      <button
        type="button"
        className="button-soft"
        disabled={patch.isPending}
        onClick={() => patch.mutate({ water_risk_override: raising ? "static" : null }, { onSuccess: onDone })}
      >
        {raising ? strings.risk.treatHigher : strings.risk.clearOverride}
      </button>
    </div>
  );
}

function LayoutForm({ s, onDone }: { s: SystemView; onDone: () => void }) {
  const change = useChangeLayout(s.id);
  const [confirming, setConfirming] = useState(false);
  const active = s.sites.filter((x) => x.status === "active").map((x) => x.site_key);

  return (
    <SaveForm
      key={JSON.stringify(s.layout)}
      initial={layoutDraft(s.layout)}
      submitLabel={confirming ? strings.layout.confirm : strings.layout.change}
      canSubmit={(d) => {
        const layout = toLayout(d);
        return layout !== null && fitErrors(s.container, layout).length === 0;
      }}
      onSave={async (d) => {
        if (!confirming) {
          setConfirming(true);
          return;
        }
        await change.mutateAsync(toLayout(d)!);
        setConfirming(false);
        onDone();
      }}
      render={(d, set) => {
        const layout = toLayout(d);
        const removed = layout ? active.filter((k) => !siteKeys(layout).includes(k)) : [];
        return (
          <>
            <LayoutFields
              draft={d}
              set={(next) => {
                setConfirming(false);
                set(next);
              }}
            />
            <FitErrors errors={fitErrors(s.container, layout)} />
            {confirming && (
              <p className={removed.length ? "warning" : "muted"} role="status">
                {removed.length
                  ? strings.layout.confirmRemoval(
                      removed.map((k) => siteLabel(s.layout, k) || strings.layout.unnamedSpot),
                    )
                  : strings.layout.noRemoval}
              </p>
            )}
          </>
        );
      }}
    />
  );
}

function RetireForm({ s, onDone }: { s: SystemView; onDone: () => void }) {
  const retire = useSingleFlight(useRetireSystem(s.id));
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="stack">
      {retire.error && (
        <p className="form-error" role="alert">
          {errorText(retire.error)}
        </p>
      )}
      {confirming ? (
        <>
          <p>{strings.retire.confirm}</p>
          <div className="stack-tight">
            <button
              type="button"
              className="button-danger"
              disabled={retire.isPending}
              onClick={() => retire.mutate(undefined, { onSuccess: onDone })}
            >
              {strings.retire.yes}
            </button>
            <button type="button" className="button-soft" onClick={() => setConfirming(false)}>
              {strings.actions.cancel}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="button-danger" onClick={() => setConfirming(true)}>
          {strings.retire.action}
        </button>
      )}
    </div>
  );
}

/** From an empty spot: place a plant that has no place yet, or start a new one here. */
function PutHere({
  s,
  siteKey,
  onDone,
  onNewPlant,
}: {
  s: SystemView;
  siteKey: string;
  onDone: () => void;
  onNewPlant: (siteId: string) => void;
}) {
  const all = usePlants();
  const place = useSingleFlight(usePlacePlant());
  const site = s.sites.find((x) => x.status === "active" && x.site_key === siteKey);
  if (!site) return null;
  const loose = (all.data ?? []).filter((p) => p.placement === null);
  return (
    <div className="stack-tight">
      <span className="field-label">{strings.system.loosePlants}</span>
      {all.data && !loose.length && <p className="muted small">{strings.system.noLoosePlants}</p>}
      {loose.map((p) => (
        <button
          key={p.id}
          type="button"
          className="button-soft"
          disabled={place.isPending}
          onClick={() => place.mutate({ plantId: p.id, target: { type: "site", id: site.id } }, { onSuccess: onDone })}
        >
          {p.name}
          {p.cultivar ? ` · ${p.cultivar}` : ""}
        </button>
      ))}
      {place.error && (
        <p className="form-error" role="alert">
          {loadErrorText(place.error)}
        </p>
      )}
      <button type="button" className="button-main" onClick={() => onNewPlant(site.id)}>
        {strings.system.newPlantHere}
      </button>
    </div>
  );
}
