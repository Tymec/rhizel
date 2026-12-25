import { type Photo, relTime } from "@rhizel/shared";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, qs } from "../../api/client";
import { useGallery } from "../../api/galleryQueries";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { PhotoInput } from "../PhotoInput";
import { loadErrorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Skeleton } from "../Skeleton";

const S = strings.guides;

/** A photo for the text: a new one, or one the grower already has. */
export function GuidePhotoSheet({
  open,
  guideId,
  canAdd,
  send,
  onPick,
  onClose,
}: {
  open: boolean;
  /** Null for a guide not saved yet. */
  guideId: string | null;
  /** False while the guide can't be saved, so a new photo has nothing to belong to. */
  canAdd: boolean;
  /** Saves the guide if needed, uploads the photo to it and puts it in the text. */
  send: (file: File, caption: string) => Promise<unknown>;
  onPick: (photo: Photo) => void;
  onClose: () => void;
}) {
  const online = useOnline();
  return (
    <Sheet open={open} title={S.photoTitle} closeLabel={strings.actions.close} onClose={onClose}>
      {open && (
        <div className="stack" tabIndex={-1} data-autofocus>
          <section className="stack-tight" aria-label={S.photoNew}>
            <div className="section-h">
              <h2>{S.photoNew}</h2>
            </div>
            {!online ? (
              <p className="muted small">{strings.offline.needsConnection}</p>
            ) : canAdd ? (
              <PhotoInput ownerType="guide" ownerId={guideId ?? "new"} send={send} onDone={onClose} />
            ) : (
              <p className="muted small">{S.photoNeedsTitle}</p>
            )}
          </section>
          <YourPhotos guideId={guideId} onPick={onPick} />
        </div>
      )}
    </Sheet>
  );
}

/** This guide's own photos (the Gallery leaves them out), then everything in the Gallery. */
function YourPhotos({ guideId, onPick }: { guideId: string | null; onPick: (p: Photo) => void }) {
  const own = useQuery({
    queryKey: ["guides", "photos", guideId],
    queryFn: () => apiFetch<Photo[]>(`/api/photos${qs({ owner_type: "guide", owner_id: guideId! })}`),
    enabled: guideId !== null,
  });
  const rest = useGallery({});
  const photos = [...(own.data ?? []), ...(rest.data?.pages.flatMap((p) => p.photos) ?? [])];
  const error = rest.error ?? own.error;
  return (
    <section className="stack-tight" aria-label={S.photoYours}>
      <div className="section-h">
        <h2>{S.photoYours}</h2>
      </div>
      {rest.isPending && <Skeleton kind="rows" rows={2} />}
      {error && (
        <p className="form-error" role="alert">
          {loadErrorText(error)}
        </p>
      )}
      {rest.data && !photos.length && <p className="muted small">{S.photoNone}</p>}
      <div className="gallery-grid">
        {photos.map((p) => (
          <button
            key={p.id}
            type="button"
            className="gallery-tile"
            aria-label={p.caption ?? strings.photos.tile(relTime(p.taken_at))}
            onClick={() => onPick(p)}
          >
            <img src={p.thumb_url} alt="" loading="lazy" />
          </button>
        ))}
      </div>
      {rest.hasNextPage && (
        <button
          type="button"
          className="button-soft"
          disabled={rest.isFetchingNextPage}
          onClick={() => void rest.fetchNextPage()}
        >
          {strings.gallery.showOlder}
        </button>
      )}
    </section>
  );
}
