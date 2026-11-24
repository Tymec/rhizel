import { useEffect, useState } from "react";
import { useUploadPhoto } from "../api/plantQueries";
import { useSingleFlight } from "../api/singleFlight";
import { strings } from "../strings";
import { Icon } from "./icons";
import { errorText } from "./SaveForm";

/**
 * Take a photo with the camera or pick one from the gallery, see it, add a caption, upload.
 * A failure keeps both. "Take photo" shows only on touch devices (CSS); a PC gets the file picker.
 */
export function PhotoInput({
  ownerType,
  ownerId,
  onDone,
}: {
  ownerType: string;
  ownerId: string;
  onDone?: () => void;
}) {
  const upload = useSingleFlight(useUploadPhoto());
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState("");

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setFile(f);
    e.target.value = ""; // the same photo can be picked again
  };

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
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
      {upload.error && (
        <p className="form-error" role="alert">
          {errorText(upload.error)}
        </p>
      )}
      <button type="submit" className="button-main" disabled={!file || upload.isPending}>
        {upload.isPending ? strings.photo.uploading : strings.photo.upload}
      </button>
    </form>
  );
}
