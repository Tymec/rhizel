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
import { SaveSheet } from "./SaveSheet";
import { usePageVisible } from "./useOnScreen";

const S = strings.cameras;

type Props = { camera: EquipmentView; sees: CameraSeen[]; target?: Target; onClose: () => void };

/** The picture as large as it goes, dark in both themes. */
function Full({ camera, sees, target, onClose }: Props) {
  const online = useOnline();
  const visible = usePageVisible();
  const [menu, setMenu] = useState(false);
  const [saving, setSaving] = useState<NonNullable<ReturnType<typeof useFrame>["frame"]> | null>(null);
  const navigate = useNavigate();
  const everyS = camera.camera?.show_every_s ?? 5;
  const canSave = camera.camera?.save_pictures ?? false;
  const live = useCameraLive(camera.id, visible && online && !saving, everyS);
  const picture = useFrame(camera.id, live.data?.frame ?? null);
  const state = live.data?.state;
  const timelapse = useTimelapse(camera.id);
  const hasTimelapse = Boolean(timelapse.data && (timelapse.data.on || timelapse.data.count > 0));
  const stale = !online || live.isError || (state !== undefined && state !== "ok");
  const note = !online
    ? S.offline
    : live.isError
      ? S.failed
      : stale && live.data?.message
        ? `${live.data.message}.`
        : null;
  // Only true while pictures are coming. Offline, or with nothing yet to show, the note or the picture's place
  // already says so.
  const pace = !online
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
        sub={picture.frame && `${stale || !picture.frame.current ? "" : `${S.cardNow} · `}${S.time(picture.frame.at)}`}
        closeLabel={strings.actions.close}
        onClose={onClose}
      >
        <div className={stale ? "cam-full-picture cam-dim" : "cam-full-picture"}>
          {picture.src ? <img src={picture.src} alt={S.pictureAlt(camera.name)} /> : <p role="status">{S.waiting}</p>}
        </div>
        {note && (
          <p className="cam-full-note" role="status">
            {note}
          </p>
        )}
        {about && <p className="muted small">{about}</p>}
        {picture.src && <p className="muted small cam-pinch">{S.pinch}</p>}
        <div className="cam-full-actions">
          {canSave && sees.length > 0 && (
            <button
              type="button"
              className="button-main"
              disabled={!picture.frame || !online}
              onClick={() => setSaving(picture.frame!)}
            >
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
