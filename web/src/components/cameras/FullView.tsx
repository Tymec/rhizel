import type { CameraSeen, EquipmentView } from "@rhizel/shared";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useCameraLive, useFrame, useTimelapse } from "../../api/cameraQueries";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { ActionMenu } from "../ActionMenu";
import { Icon } from "../icons";
import { Sheet } from "../Sheet";
import type { Target } from "./CameraCard";
import { LivePicture } from "./LivePicture";
import { type Held, SaveSheet, useToSave } from "./SaveSheet";
import { type LiveVideo, showsVideo } from "./useLiveVideo";
import { usePageVisible } from "./useOnScreen";

const S = strings.cameras;

type Props = {
  camera: EquipmentView;
  sees: CameraSeen[];
  target?: Target;
  /** The live video of the card it opened from: shown here too, over the same connection. */
  video?: LiveVideo;
  onClose: () => void;
};

/** The picture as large as it goes, dark in both themes. */
function Full({ camera, sees, target, video, onClose }: Props) {
  const online = useOnline();
  const visible = usePageVisible();
  const [menu, setMenu] = useState(false);
  const [saving, setSaving] = useState<Held | null>(null);
  const navigate = useNavigate();
  const everyS = camera.camera?.show_every_s ?? 5;
  const canSave = camera.camera?.save_pictures ?? false;
  const live = useCameraLive(camera.id, visible && online && !saving && !video?.on, everyS);
  const picture = useFrame(camera.id, live.data?.frame ?? null);
  const toSave = useToSave(camera.id, video?.on ?? false, picture.frame, setSaving);
  const showVideo = showsVideo(video, live, picture);
  const state = live.data?.state;
  const timelapse = useTimelapse(camera.id);
  const hasTimelapse = Boolean(timelapse.data && (timelapse.data.on || timelapse.data.count > 0));
  const stale = !online || (!video?.on && live.isError) || (!showVideo && state !== undefined && state !== "ok");
  const note = !online
    ? S.offline
    : !stale
      ? video?.failed
        ? `${video.reason ? `${video.reason}.` : S.noLive} ${S.stillWorks}`
        : null
      : live.isError
        ? S.failed
        : live.data?.message
          ? `${live.data.message}.`
          : null;
  // Only true while pictures are coming. Offline, or with nothing yet to show, the note or the picture's place
  // already says so.
  const pace =
    !online || showVideo || video?.on
      ? null
      : live.isError
        ? S.retryingSoon
        : state === "ok"
          ? picture.frame && !picture.frame.current
            ? S.checked(everyS)
            : S.every(everyS)
          : state === "login_refused" || state === "login_missing"
            ? S.notRetrying
            : state === "unreachable" || state === "not_a_picture"
              ? S.retrying
              : picture.src
                ? S.connecting
                : null;
  const about = `${S.looksLine(sees.map((s) => s.name).join(", "))}${pace ? `${pace}${/[….]$/.test(pace) ? "" : "."}` : ""}`;
  return (
    <>
      <Sheet
        open
        size="wide"
        className="cam-full"
        title={camera.name}
        sub={
          video?.on
            ? video.playing
              ? S.live
              : S.connecting
            : showVideo
              ? undefined
              : picture.frame &&
                `${stale || !picture.frame.current ? "" : `${S.cardNow} · `}${S.time(picture.frame.at)}`
        }
        closeLabel={strings.actions.close}
        onClose={onClose}
      >
        <div className={stale ? "cam-full-picture cam-dim" : "cam-full-picture"}>
          {showVideo && video ? (
            <LivePicture screen={video.screen} alt={S.pictureAlt(camera.name)} />
          ) : picture.src ? (
            <img src={picture.src} alt={S.pictureAlt(camera.name)} />
          ) : (
            <p role="status">{S.waiting}</p>
          )}
        </div>
        {note && (
          <p className="cam-full-note" role="status">
            {note}
          </p>
        )}
        {toSave.error && (
          <p className="form-error" role="alert">
            {toSave.error}
          </p>
        )}
        {about && <p className="muted small">{about}</p>}
        {(showVideo || picture.src) && <p className="muted small cam-pinch">{S.pinch}</p>}
        <div className="cam-full-actions">
          {canSave && sees.length > 0 && (
            <button type="button" className="button-main" disabled={!toSave.ready || !online} onClick={toSave.tap}>
              {S.savePicture}
            </button>
          )}
          {hasTimelapse && (
            <button
              type="button"
              className="button-soft"
              onClick={() => {
                onClose();
                navigate(`/equipment/${camera.id}/timelapse`);
              }}
            >
              {S.timelapse.title}
            </button>
          )}
          <button type="button" className="icon-button" aria-label={S.menu} onClick={() => setMenu(true)}>
            <Icon name="more" />
          </button>
        </div>
        <p className="muted small">{S.footer}</p>
      </Sheet>
      <ActionMenu
        open={menu}
        title={camera.name}
        onClose={() => setMenu(false)}
        items={[
          {
            key: "settings",
            label: S.settings,
            onSelect: () => {
              onClose();
              navigate(`/equipment/${camera.id}`);
            },
          },
        ]}
      />
      {saving && (
        <SaveSheet camera={camera} sees={sees} target={target} frame={saving} onClose={() => setSaving(null)} />
      )}
    </>
  );
}

export function FullView({ open, ...props }: Props & { open: boolean }) {
  return open ? <Full {...props} /> : null;
}
