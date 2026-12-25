import type { CareKind, EquipmentDetail, ServeTarget } from "@rhizel/shared";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { Rule } from "../api/careQueries";
import { ApiRequestError } from "../api/client";
import { useEquipmentDetail } from "../api/envQueries";
import { useEquipmentPhotos, useRestoreEquipment } from "../api/gearQueries";
import { useLocations } from "../api/queries";
import { areaHref } from "../areas";
import { ActionMenu } from "../components/ActionMenu";
import { CameraCard } from "../components/cameras/CameraCard";
import { EquipmentSheet } from "../components/gear/EquipmentSheet";
import { GuidesRow } from "../components/guides/GuidesRow";
import { Icon } from "../components/icons";
import { Card, Row, TopBar } from "../components/kit";
import { PhotoSheet } from "../components/PhotoInput";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { CameraCards } from "./equipment/CameraCards";
import { NowCard } from "./equipment/NowCard";
import { ReadingsCard } from "./equipment/ReadingsCard";
import { ThisMonthCard } from "./equipment/ThisMonthCard";
import { RuleSheet, UpkeepCard } from "./equipment/UpkeepCard";
import { WarmsCard } from "./equipment/WarmsCard";
import { WattsCard } from "./equipment/WattsCard";

const P = strings.gear.page;
const S = strings.gear.equipment;

const href = (locationId: string, type: ServeTarget | "area", id: string) =>
  type === "area"
    ? areaHref(locationId, id)
    : type === "plant"
      ? `/plants/${id}`
      : type === "system"
        ? `/systems/${id}`
        : `/vessels/${id}`;

/** What it reaches, as links (wide screens; the phone has the line in Now). */
function ReachesCard({ e }: { e: EquipmentDetail }) {
  const items = [
    ...e.reaches.areas.map((a) => ({ type: "area" as const, id: a.id, name: a.name })),
    ...e.reaches.items.map((i) => ({ type: i.type, id: i.id, name: i.name })),
  ];
  if (items.length === 0) return null;
  return (
    <section className="stack-tight" aria-label={P.reaches}>
      <div className="section-h">
        <h2>{P.reaches}</h2>
      </div>
      <Card>
        {items.map((i) => (
          <Row key={`${i.type}:${i.id}`} to={href(e.location_id, i.type, i.id)} title={i.name} chevron />
        ))}
      </Card>
    </section>
  );
}

/** One piece of equipment: what it is set to, its readings and this month's electricity. */
export function Equipment() {
  const { id = "" } = useParams();
  const detail = useEquipmentDetail(id);
  const rooms = useLocations();
  const restore = useRestoreEquipment(id);
  const photos = useEquipmentPhotos(id);
  const wide = useWide();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [rule, setRule] = useState<{ editing: Rule | "new"; kind?: CareKind } | null>(null);
  const gone = detail.error instanceof ApiRequestError && detail.error.status === 404;
  // Deleted from the sheet: nothing left to show.
  useEffect(() => {
    if (gone) navigate("/places", { replace: true });
  }, [gone, navigate]);
  if (!detail.data)
    return detail.error ? <p className="page muted">{loadErrorText(detail.error)}</p> : <Skeleton kind="page" />;
  const e = detail.data;
  const room = rooms.data?.find((r) => r.id === e.location_id);
  // The area it sits in (several: all of them), else the room.
  const where = e.reaches.areas.length ? e.reaches.areas.map((a) => a.name).join(", ") : room?.name;
  const stopped = e.status === "retired";
  // A heater that can be moved says what it warms, with Move, where others say what they reach.
  const warms = e.kind === "heater" && !e.reaches.whole_room && !stopped;
  const moreButton = (
    <button type="button" className="icon-button" aria-label={P.menu} onClick={() => setMenu(true)}>
      <Icon name="more" />
    </button>
  );
  const camera = e.kind === "camera";
  const picture = camera && e.camera && !stopped && (
    <CameraCard camera={e} heading={strings.cameras.now} bare held={connecting} />
  );
  const cameraCards = camera && <CameraCards e={e} roomName={room?.name ?? ""} onConnecting={setConnecting} />;
  const upkeep = (
    <UpkeepCard e={e} onAdd={(kind) => setRule({ editing: "new", kind })} onEdit={(r) => setRule({ editing: r })} />
  );
  const guides = <GuidesRow type="equipment" id={e.id} name={e.name} />;
  // Photos of equipment stay out of the Gallery: no See all, every photo is in the strip.
  const strip = <PhotoStrip photos={photos.data} error={photos.error} ownerName={e.name} hideWhenEmpty />;
  return (
    <section className="page stack">
      <TopBar
        backTo={`/places/${e.location_id}`}
        backLabel={room?.name ?? P.back}
        title={e.name}
        menu={!wide && !stopped && moreButton}
      />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{e.name}</h1>
          <p className="muted">{[strings.gear.kinds[e.kind], where].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="page-head-actions">
          {stopped && (
            <button type="button" className="button-soft" disabled={restore.isPending} onClick={() => restore.mutate()}>
              {S.restore}
            </button>
          )}
          <button type="button" className={wide ? "button-outline" : "button-soft"} onClick={() => setEditing(true)}>
            {strings.actions.edit}
          </button>
          {wide && !stopped && moreButton}
        </div>
      </header>
      {restore.error && (
        <p className="form-error" role="alert">
          {errorText(restore.error)}
        </p>
      )}
      {wide ? (
        <div className="equipment-cols">
          <div className="stack">
            {picture}
            {/* With no picture to show, what it sees and its connection take this column. */}
            {!picture && cameraCards}
            {!camera && <NowCard e={e} withReach={false} />}
            {upkeep}
            <ReadingsCard e={e} />
            {guides}
          </div>
          <div className="stack">
            {picture && cameraCards}
            {strip}
            <ThisMonthCard e={e} />
            <WattsCard e={e} />
            {warms && <WarmsCard e={e} roomName={room?.name} />}
            {!warms && !camera && <ReachesCard e={e} />}
          </div>
        </div>
      ) : (
        <div className="stack">
          {picture}
          {cameraCards}
          {!camera && <NowCard e={e} withReach={!warms} />}
          {warms && <WarmsCard e={e} roomName={room?.name} />}
          {upkeep}
          <ReadingsCard e={e} />
          {strip}
          <ThisMonthCard e={e} />
          <WattsCard e={e} />
          {guides}
        </div>
      )}
      <ActionMenu
        open={menu}
        title={e.name}
        onClose={() => setMenu(false)}
        items={[
          {
            key: "photo",
            label: strings.gear.upkeep.addPhoto,
            sub: strings.gear.upkeep.addPhotoSub,
            onSelect: () => setPhotoOpen(true),
          },
          {
            key: "reminder",
            label: strings.gear.upkeep.addReminder,
            sub: strings.gear.upkeep.addReminderSub,
            onSelect: () => setRule({ editing: "new" }),
          },
        ]}
      />
      <PhotoSheet
        open={photoOpen}
        sub={e.name}
        ownerType="equipment"
        ownerId={e.id}
        onClose={() => setPhotoOpen(false)}
      />
      <RuleSheet e={e} editing={rule?.editing ?? null} initialKind={rule?.kind} onClose={() => setRule(null)} />
      <EquipmentSheet
        open={editing}
        onClose={() => setEditing(false)}
        locationId={e.location_id}
        roomName={room?.name}
        equipment={e}
      />
    </section>
  );
}
