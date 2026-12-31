import { useState } from "react";
import { Link } from "react-router";
import { useDeletePhoto, usePatchPhoto } from "../api/plantQueries";
import { useSingleFlight } from "../api/singleFlight";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Icon } from "./icons";
import { errorText } from "./SaveForm";
import { useToast } from "./Toast";

/** The full photo with its caption (editable) and Delete (asks once: a deleted photo can't come back). */
export function PhotoViewer({
  id,
  src,
  caption,
  origin,
  owner,
  onDone,
}: {
  id: string;
  src: string;
  caption: string | null;
  /** The plant this photo came back from (undo graduation). */
  origin?: string | null;
  /** Where the photo lives, for a viewer opened away from its page (the Gallery). */
  owner?: { name: string; to: string };
  onDone: () => void;
}) {
  const patch = useSingleFlight(usePatchPhoto());
  const del = useSingleFlight(useDeletePhoto());
  const toast = useToast();
  const wide = useWide();
  const [text, setText] = useState(caption ?? "");
  const [sure, setSure] = useState(false);
  const error = patch.error ?? del.error;
  const changed = text.trim() !== (caption ?? "");

  return (
    <>
      {/* On a phone the sheet opens on the photo, not the caption field: looking at a photo must not pop the keyboard. */}
      <img
        className="photo-viewer-img"
        src={src}
        alt={caption ?? strings.photo.viewerTitle}
        tabIndex={-1}
        data-autofocus={wide ? undefined : true}
      />
      {origin && <p className="muted small photo-origin">{strings.photos.from(origin)}</p>}
      {owner && (
        <p className="photo-owner">
          <Link to={owner.to} className="small">
            {strings.photos.open(owner.name)}
            <Icon name="forward" size={14} />
          </Link>
        </p>
      )}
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
      <div className="stack-tight">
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
