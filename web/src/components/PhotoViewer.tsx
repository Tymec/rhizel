import { useState } from "react";
import { useDeletePhoto, usePatchPhoto } from "../api/plantQueries";
import { useSingleFlight } from "../api/singleFlight";
import { strings } from "../strings";
import { errorText } from "./SaveForm";
import { useToast } from "./Toast";

/** The full photo with its caption (editable) and Delete (asks once: a deleted photo can't come back). */
export function PhotoViewer({
  id,
  src,
  caption,
  onDone,
}: {
  id: string;
  src: string;
  caption: string | null;
  onDone: () => void;
}) {
  const patch = useSingleFlight(usePatchPhoto());
  const del = useSingleFlight(useDeletePhoto());
  const toast = useToast();
  const [text, setText] = useState(caption ?? "");
  const [sure, setSure] = useState(false);
  const error = patch.error ?? del.error;
  const changed = text.trim() !== (caption ?? "");

  return (
    <>
      <img className="photo-viewer-img" src={src} alt={caption ?? strings.photo.viewerTitle} />
      <div className="field">
        <label htmlFor={`${id}-caption`}>{strings.photo.caption}</label>
        <input id={`${id}-caption`} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
      </div>
      {error && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {changed && (
        <button
          type="button"
          className="button-main"
          disabled={patch.isPending}
          onClick={() => patch.mutate({ id, caption: text.trim() || null }, { onSuccess: onDone })}
        >
          {strings.photo.saveCaption}
        </button>
      )}
      <div className="entry-foot">
        <p className="muted small">{strings.photo.deleteHint}</p>
        <button
          type="button"
          className="button-danger"
          disabled={del.isPending}
          onClick={() => {
            if (!sure) return setSure(true);
            del.mutate(id, {
              onSuccess: () => {
                onDone();
                toast.show(strings.photo.deleted);
              },
            });
          }}
        >
          {sure ? strings.photo.confirmDelete : strings.photo.delete}
        </button>
      </div>
    </>
  );
}
