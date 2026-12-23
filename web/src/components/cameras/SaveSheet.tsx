import type { CameraLive, CameraSeen, EquipmentView } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useFrame, useSavePicture, useTryNow } from "../../api/cameraQueries";
import { ApiRequestError, apiFetch } from "../../api/client";
import { invalidatePhotoViews } from "../../api/plantQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import type { Target } from "./CameraCard";

const S = strings.cameras;

type Held = NonNullable<CameraLive["frame"]>;

const keyOf = (t: { type: string; id: string }) => `${t.type}:${t.id}`;

/** Saves the picture that was on screen at the tap as an ordinary photo of one thing the camera sees. */
export function SaveSheet({
  camera,
  sees,
  target,
  frame: tapped,
  onClose,
}: {
  camera: EquipmentView;
  sees: CameraSeen[];
  target?: Target;
  frame: Held;
  onClose: () => void;
}) {
  const [frame, setFrame] = useState(tapped);
  const picture = useFrame(camera.id, frame);
  const [picked, setPicked] = useState(() => {
    const here = sees.find((s) => target && keyOf(s) === keyOf(target));
    return keyOf(here ?? sees[0]!);
  });
  const [caption, setCaption] = useState("");
  const captionId = useId();
  const online = useOnline();
  const save = useSingleFlight(useSavePicture(camera.id));
  const newest = useTryNow(camera.id);
  const toast = useToast();
  const qc = useQueryClient();
  const gone = save.error instanceof ApiRequestError && save.error.status === 410;
  const submit = () => {
    const to = sees.find((s) => keyOf(s) === picked);
    if (!to) return;
    save.mutate(
      {
        frame: frame.id,
        target: { type: to.type, id: to.id },
        ...(caption.trim() ? { caption: caption.trim() } : {}),
      },
      {
        onSuccess: (photo) => {
          onClose();
          toast.show(S.saved, async () => {
            await apiFetch(`/api/photos/${photo.id}`, { method: "DELETE" });
            invalidatePhotoViews(qc);
          });
        },
      },
    );
  };
  return (
    <Sheet
      open
      title={S.savePicture}
      sub={`${camera.name} · ${S.time(frame.at)}`}
      onClose={onClose}
      footer={
        <button type="button" className="button-main" disabled={!online || gone || save.isPending} onClick={submit}>
          {save.isPending ? strings.actions.saving : S.save}
        </button>
      }
    >
      <div className="cam-test">{picture.src && <img src={picture.src} alt={S.pictureAlt(camera.name)} />}</div>
      <div className="field">
        <span className="field-label">{S.saveTo}</span>
        <div className="gear-chips cam-targets" role="group" aria-label={S.saveTo}>
          {sees.map((s) => (
            <button
              key={keyOf(s)}
              type="button"
              className="chip-button"
              aria-pressed={picked === keyOf(s)}
              onClick={() => setPicked(keyOf(s))}
            >
              {s.type === "batch" ? S.batchChip(s.name) : s.name}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label htmlFor={captionId}>{S.caption}</label>
        <input id={captionId} value={caption} maxLength={500} onChange={(e) => setCaption(e.target.value)} />
      </div>
      {gone ? (
        <div className="stack-tight">
          <p className="form-error" role="alert">
            {S.gone}
          </p>
          <button
            type="button"
            className="button-soft"
            disabled={newest.isPending}
            onClick={() =>
              newest.mutate(undefined, {
                onSuccess: (live) => {
                  if (!live.frame) return;
                  setFrame(live.frame);
                  save.reset();
                },
              })
            }
          >
            {S.newest}
          </button>
          {/* Why there is no newer one: the request's own error, else what the camera said. */}
          {(newest.error || (newest.data && !newest.data.frame)) && (
            <p className="form-error" role="alert">
              {newest.error ? errorText(newest.error) : newest.data?.message ? `${newest.data.message}.` : S.noPicture}
            </p>
          )}
        </div>
      ) : (
        save.error && (
          <p className="form-error" role="alert">
            {errorText(save.error)}
          </p>
        )
      )}
    </Sheet>
  );
}
