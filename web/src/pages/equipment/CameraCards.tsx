import type { EquipmentDetail } from "@rhizel/shared";
import { useState } from "react";
import { useLocation } from "react-router";
import { useCameraDetail } from "../../api/cameraQueries";
import { usePatchEquipment } from "../../api/gearQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { areaHref } from "../../areas";
import { ConnectSheet } from "../../components/cameras/CameraSheet";
import { ReachPicker } from "../../components/gear/ReachPicker";
import { cleanServes, reachKey, sameSet, unkey } from "../../components/gear/reach";
import { useRoomThings } from "../../components/gear/useRoomThings";
import { Card, Row } from "../../components/kit";
import { errorText, loadErrorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { strings } from "../../strings";

const S = strings.cameras;

const thingHref = (type: string, id: string) =>
  type === "plant"
    ? `/plants/${id}`
    : type === "system"
      ? `/systems/${id}`
      : type === "batch"
        ? `/batches/${id}`
        : `/vessels/${id}`;

/** Change what the camera looks at: the same tick list as the heater's reach. */
function LooksSheet({ e, roomName, onClose }: { e: EquipmentDetail; roomName: string; onClose: () => void }) {
  const patch = useSingleFlight(usePatchEquipment(e.id));
  const { things, ready } = useRoomThings(e.location_id);
  const before = e.serves.map((s) => reachKey(s.type, s.id));
  const [wholeRoom, setWholeRoom] = useState(e.whole_room);
  const [serves, setServes] = useState(before);
  const changed = wholeRoom !== e.whole_room || !sameSet(serves, before);
  return (
    <Sheet
      open
      title={S.looksAt}
      sub={e.name}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button-main"
          disabled={!changed || patch.isPending}
          onClick={() =>
            patch.mutate(wholeRoom ? { whole_room: true } : { whole_room: false, serves: serves.map(unkey) }, {
              onSuccess: onClose,
            })
          }
        >
          {patch.isPending ? strings.actions.saving : strings.actions.save}
        </button>
      }
    >
      <ReachPicker
        label={S.looksAt}
        wholeNote={S.wholeRoomNote(roomName)}
        roomName={roomName}
        things={things}
        wholeRoom={wholeRoom}
        serves={serves}
        currentNames={Object.fromEntries(e.serves.map((s) => [reachKey(s.type, s.id), s.name]))}
        fromThing={false}
        onWholeRoom={setWholeRoom}
        onServes={(next) => setServes(ready ? cleanServes({ wholeRoom, serves: next }, things) : next)}
      />
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
    </Sheet>
  );
}

/** A camera's "Sees" and "Connection". The login can only be replaced, never shown. */
export function CameraCards({ e, roomName }: { e: EquipmentDetail; roomName: string }) {
  const connected = e.camera !== null;
  const detail = useCameraDetail(e.id, connected);
  const location = useLocation();
  const [looks, setLooks] = useState(false);
  const [connect, setConnect] = useState<"change" | "replace" | null>(null);
  // "Enter login" on the picture leads here.
  const asked = Boolean((location.state as { login?: boolean } | null)?.login);
  const [answered, setAnswered] = useState<string | null>(null);
  if (asked && detail.data && answered !== location.key) {
    setAnswered(location.key);
    setConnect("replace");
  }
  const d = detail.data;
  const rows = [
    ...e.reaches.areas.map((a) => ({ key: `area:${a.id}`, name: a.name, to: areaHref(e.location_id, a.id) })),
    ...(d?.sees ?? []).map((s) => ({
      key: `${s.type}:${s.id}`,
      name: s.type === "batch" ? S.batchChip(s.name) : s.name,
      to: thingHref(s.type, s.id),
    })),
  ];
  const stopped = e.status === "retired";
  return (
    <>
      <section className="stack-tight" aria-label={S.seesTitle}>
        <div className="section-h">
          <h2>{S.seesTitle}</h2>
          {!stopped && (
            <button type="button" className="link-button" onClick={() => setLooks(true)}>
              {S.change}
            </button>
          )}
        </div>
        <Card>
          {rows.map((r) => (
            <Row key={r.key} to={r.to} title={r.name} chevron />
          ))}
          {rows.length === 0 && <Row title={S.seesNothing} />}
        </Card>
      </section>
      <section className="stack-tight" aria-label={S.connection}>
        <div className="section-h">
          <h2>{S.connection}</h2>
        </div>
        <Card>
          {!connected ? (
            <Row title={S.noAddress} side={S.addAddress} onClick={() => setConnect("change")} chevron />
          ) : (
            d && (
              <>
                <Row
                  title={S.addressRow}
                  sub={<span className="cam-url">{d.url}</span>}
                  side={S.change}
                  onClick={() => setConnect("change")}
                />
                {d.login_kind === "none" ? (
                  <Row title={S.login} sub={S.loginNoneSaved} />
                ) : (
                  <Row title={S.login} sub={S.loginSaved} side={S.replace} onClick={() => setConnect("replace")} />
                )}
              </>
            )
          )}
          {detail.error && (
            <p className="form-error" role="alert">
              {loadErrorText(detail.error)}
            </p>
          )}
        </Card>
      </section>
      {looks && <LooksSheet e={e} roomName={roomName} onClose={() => setLooks(false)} />}
      <ConnectSheet
        open={connect !== null}
        id={e.id}
        name={e.name}
        saved={connected ? d : undefined}
        replace={connect === "replace"}
        onClose={() => setConnect(null)}
      />
    </>
  );
}
