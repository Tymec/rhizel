import type { CameraLive, CameraSeen, EquipmentView, Photo } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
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

export type Held = NonNullable<CameraLive["frame"]>;

const keyOf = (t: { type: string; id: string }) => `${t.type}:${t.id}`;

/** The sheet itself: the picture, what to save it on and a caption. `picked` starts on the page it was opened from. */
export function SavePictureSheet({
  name,
  sub,
  src,
  sees,
  target,
  saving,
  blocked = false,
  onSave,
  onClose,
  children,
}: {
  name: string;
  sub: string;
  src: string | undefined;
  sees: CameraSeen[];
  target?: Target;
  saving: boolean;
  blocked?: boolean;
  onSave: (to: CameraSeen, caption: string | undefined) => void;
  onClose: () => void;
  /** The error, under the form. */
  children?: ReactNode;
}) {
  const [picked, setPicked] = useState(() => {
    const here = sees.find((s) => target && keyOf(s) === keyOf(target));
    return keyOf(here ?? sees[0]!);
  });
  const [caption, setCaption] = useState("");
  const captionId = useId();
  const online = useOnline();
  const submit = () => {
    const to = sees.find((s) => keyOf(s) === picked);
    if (to) onSave(to, caption.trim() || undefined);
  };
  return (
    <Sheet
      open
      title={S.savePicture}
      sub={sub}
      onClose={onClose}
      footer={
        <button type="button" className="button-main" disabled={!online || blocked || saving} onClick={submit}>
          {saving ? strings.actions.saving : S.save}
        </button>
      }
    >
      <div className="cam-test">{src && <img src={src} alt={S.pictureAlt(name)} />}</div>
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
      {children}
    </Sheet>
  );
}

/** "Photo added" with Undo, after a save. */
export function useSavedToast() {
  const toast = useToast();
  const qc = useQueryClient();
  return (photo: Photo) =>
    toast.show(S.saved, async () => {
      await apiFetch(`/api/photos/${photo.id}`, { method: "DELETE" });
      invalidatePhotoViews(qc);
    });
}

/**
 * The picture "Save this picture" is about: the one on screen at the tap. Live video isn't kept anywhere, so while it
 * plays the camera is asked for an ordinary picture at the tap.
 */
export function useToSave(id: string, playing: boolean, shown: Held | undefined, save: (frame: Held) => void) {
  const fresh = useSingleFlight(useTryNow(id));
  const answer = fresh.data;
  const tap = () => {
    if (!playing) return shown && save(shown);
    fresh.mutate(undefined, { onSuccess: (live) => live.state === "ok" && live.frame && save(live.frame) });
  };
  let error: string | null = null;
  if (fresh.error) error = errorText(fresh.error);
  else if (answer && (answer.state !== "ok" || !answer.frame))
    error = answer.message ? `${answer.message}.` : S.noPicture;
  return { tap, ready: (playing || shown !== undefined) && !fresh.isPending, error: playing ? error : null };
}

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
  const save = useSingleFlight(useSavePicture(camera.id));
  const newest = useTryNow(camera.id);
  const saved = useSavedToast();
  const gone = save.error instanceof ApiRequestError && save.error.status === 410;
  return (
    <SavePictureSheet
      name={camera.name}
      sub={`${camera.name} · ${S.time(frame.at)}`}
      src={picture.src}
      sees={sees}
      target={target}
      saving={save.isPending}
      blocked={gone}
      onClose={onClose}
      onSave={(to, caption) =>
        save.mutate(
          { frame: frame.id, target: { type: to.type, id: to.id }, ...(caption ? { caption } : {}) },
          {
            onSuccess: (photo) => {
              onClose();
              saved(photo);
            },
          },
        )
      }
    >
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
    </SavePictureSheet>
  );
}
