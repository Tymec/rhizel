import { useState } from "react";
import { useCameras, useCamerasSeeing } from "../../api/cameraQueries";
import { strings } from "../../strings";
import { CameraCard, type Target } from "./CameraCard";

const S = strings.cameras;

/** The "Camera" section of a tray's, plant's, system's or batch's page: nothing when no camera sees it. */
export function ThingCameras({ type, id }: Target) {
  const cameras = useCamerasSeeing(type, id);
  const cards = cameras.map((c) => (
    <CameraCard key={c.id} camera={c} target={{ type, id }} heading={cameras.length === 1 ? S.one : undefined} />
  ));
  if (cameras.length < 2) return cards;
  // Several: one heading, and each card saves from its own line.
  return (
    <section className="stack-tight" aria-label={S.many}>
      <div className="section-h">
        <h2>{S.many}</h2>
      </div>
      {cards}
    </section>
  );
}

/**
 * All of a room's cameras, two across on wide screens. With three or more, the second and later stay folded and
 * their pictures aren't asked for until opened.
 */
export function RoomCameras({ locationId }: { locationId: string }) {
  const cameras = useCameras(locationId);
  const [open, setOpen] = useState(false);
  if (cameras.length === 0) return null;
  const folded = cameras.length >= 3 && !open;
  const title = cameras.length > 1 ? S.many : S.one;
  return (
    <section className="stack-tight" aria-label={title}>
      <div className="section-h">
        <h2>{title}</h2>
      </div>
      <div className={cameras.length > 1 && !folded ? "cam-grid" : "stack-tight"}>
        {(folded ? cameras.slice(0, 1) : cameras).map((c) => (
          <CameraCard key={c.id} camera={c} room />
        ))}
      </div>
      {folded && (
        <button type="button" className="button-soft" onClick={() => setOpen(true)}>
          {S.more(cameras.length - 1)}
        </button>
      )}
    </section>
  );
}
