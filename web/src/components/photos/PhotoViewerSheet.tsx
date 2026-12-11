import { type Photo, relTime, type TimelineEvent } from "@rhizel/shared";
import { strings } from "../../strings";
import { PhotoViewer } from "../PhotoViewer";
import { Sheet } from "../Sheet";

/** What a strip or the Gallery needs of a photo. */
export type StripPhoto = {
  id: string;
  thumb_url: string;
  full_url: string;
  caption: string | null;
  taken_at: string;
  moved_from: string | null;
};

export const stripPhotoOf = (p: Photo): StripPhoto => ({
  id: p.id,
  thumb_url: p.thumb_url,
  full_url: p.full_url,
  caption: p.caption,
  taken_at: p.taken_at,
  moved_from: p.moved_from,
});

/** A photo event of a plant's, system's or vessel's timeline. */
export const stripPhotoOfEvent = (e: TimelineEvent): StripPhoto => ({
  id: String(e.data.photo_id),
  thumb_url: String(e.data.thumb_url),
  full_url: String(e.data.full_url),
  caption: (e.data.caption as string | null) ?? null,
  taken_at: e.time,
  moved_from: null,
});

/** One photo, full size, with its caption and Delete (the same dialog from every strip and the Gallery). */
export function PhotoViewerSheet({
  photo,
  ownerName,
  owner,
  onClose,
}: {
  photo: StripPhoto | null;
  ownerName: string;
  /** Set where the photo's own page isn't the one you're on. */
  owner?: { name: string; to: string };
  onClose: () => void;
}) {
  return (
    <Sheet
      open={photo !== null}
      title={strings.photo.viewerTitle}
      sub={photo ? `${ownerName} · ${relTime(photo.taken_at)}` : undefined}
      closeLabel={strings.actions.close}
      onClose={onClose}
    >
      {photo && (
        <PhotoViewer
          key={photo.id}
          id={photo.id}
          src={photo.full_url}
          caption={photo.caption}
          origin={photo.moved_from}
          owner={owner}
          onDone={onClose}
        />
      )}
    </Sheet>
  );
}
