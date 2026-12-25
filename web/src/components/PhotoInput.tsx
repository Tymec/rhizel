import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useUploadPhoto } from "../api/plantQueries";
import { useSingleFlight } from "../api/singleFlight";
import { strings } from "../strings";
import { Icon } from "./icons";
import { photoErrorText, photoSizeProblem } from "./photoErrors";
import { Sheet } from "./Sheet";

/**
 * Take a photo with the camera or pick one from the gallery, see it, add a caption, upload.
 * A failure keeps both. "Take photo" shows only on touch devices (CSS); a PC gets the file picker.
 */
export function PhotoInput({
  ownerType,
  ownerId,
  onDone,
  send,
  renderLayout,
}: {
  ownerType: string;
  ownerId: string;
  onDone?: () => void;
  /** Sends the photo instead of the usual upload, e.g. when the owner has to be saved first. */
  send?: (file: File, caption: string) => Promise<unknown>;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const formId = useId();
  const usual = useUploadPhoto();
  const upload = useSingleFlight(
    useMutation({
      mutationFn: (v: { ownerType: string; ownerId: string; file: File; caption: string }) =>
        send ? send(v.file, v.caption) : usual.mutateAsync(v),
    }),
  );
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [pickError, setPickError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    const problem = f ? photoSizeProblem(f) : null;
    setPickError(problem);
    upload.reset();
    if (f && !problem) setFile(f);
    e.target.value = ""; // the same photo can be picked again
  };

  const submitButton = (
    <button
      type="submit"
      form={renderLayout ? formId : undefined}
      className="button-main"
      disabled={!file || upload.isPending}
    >
      {upload.isPending ? strings.photo.uploading : strings.photo.upload}
    </button>
  );

  const body = (
    <form
      id={renderLayout ? formId : undefined}
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        setPickError(null); // about a file that was turned down, not the one going out
        if (file) upload.mutate({ ownerType, ownerId, file, caption }, { onSuccess: () => onDone?.() });
      }}
    >
      {preview && <img className="photo-preview" src={preview} alt={strings.photo.preview} />}
      <div className="photo-picks">
        <label className="photo-pick photo-pick-camera">
          <input className="visually-hidden" type="file" accept="image/*" capture="environment" onChange={pick} />
          <Icon name="photo" />
          {strings.photo.take}
        </label>
        <label className="photo-pick">
          <input className="visually-hidden" type="file" accept="image/*" onChange={pick} />
          <Icon name="plus" />
          {strings.photo.choose}
        </label>
      </div>
      <div className="field">
        <label htmlFor={`${ownerId}-caption`}>{strings.photo.caption}</label>
        <input id={`${ownerId}-caption`} value={caption} onChange={(e) => setCaption(e.target.value)} />
      </div>
      {(pickError || upload.error) && (
        <p className="form-error" role="alert">
          {pickError ?? photoErrorText(upload.error)}
        </p>
      )}
      {!renderLayout && submitButton}
    </form>
  );

  if (renderLayout) return renderLayout(body, submitButton);
  return body;
}

/** Standard photo upload dialog with a pinned full-bleed footer (UI design §12.2). */
export function PhotoSheet({
  open,
  sub,
  ownerType,
  ownerId,
  onClose,
  onDone,
}: {
  open: boolean;
  sub?: string;
  ownerType: string;
  ownerId: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  if (!open) return null;
  return (
    <PhotoInput
      ownerType={ownerType}
      ownerId={ownerId}
      onDone={onDone ?? onClose}
      renderLayout={(body, footer) => (
        <Sheet open title={strings.photo.title} sub={sub} onClose={onClose} footer={footer}>
          {body}
        </Sheet>
      )}
    />
  );
}
