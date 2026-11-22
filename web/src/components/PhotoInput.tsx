import { useId, useState } from "react";
import { useUploadPhoto } from "../api/plantQueries";
import { strings } from "../strings";
import { errorText } from "./SaveForm";
import { useSingleFlight } from "../api/singleFlight";

/** Choose a photo (the phone offers the camera), add a caption, upload. A failure keeps both. */
export function PhotoInput({ ownerType, ownerId, onDone }: { ownerType: string; ownerId: string; onDone?: () => void }) {
  const upload = useSingleFlight(useUploadPhoto());
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const fileId = useId();
  const captionId = useId();
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (file) upload.mutate({ ownerType, ownerId, file, caption }, { onSuccess: () => onDone?.() });
      }}
    >
      <div className="field">
        <label htmlFor={fileId}>{strings.photo.choose}</label>
        <input id={fileId} type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </div>
      <div className="field">
        <label htmlFor={captionId}>{strings.photo.caption}</label>
        <input id={captionId} value={caption} onChange={(e) => setCaption(e.target.value)} />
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
