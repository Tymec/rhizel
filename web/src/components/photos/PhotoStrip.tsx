import { relTime } from "@rhizel/shared";
import { useState } from "react";
import { Link } from "react-router";
import { strings } from "../../strings";
import { Card } from "../kit";
import { PhotoSheet } from "../PhotoInput";
import { loadErrorText } from "../SaveForm";
import { Skeleton } from "../Skeleton";
import { PhotoViewerSheet, type StripPhoto } from "./PhotoViewerSheet";

const SHOWN = 8;

/**
 * The newest photos of one thing (plant, seed batch, system, vessel, equipment, node or product), See all above 8 (when it has a
 * Gallery search), and Photo (or the label given) where the page wants an add link in the strip. A tapped tile opens the viewer here. The heading counts the photos until See all
 * does. A strip that is always there keeps its heading (and Photo) while the photos load or when they can't; one
 * that hides when empty shows up with its first photo.
 */
export function PhotoStrip({
  photos,
  error,
  ownerName,
  gallery,
  add,
  hideWhenEmpty = false,
}: {
  /** Newest first; undefined while loading. */
  photos: StripPhoto[] | undefined;
  /** Why they couldn't load, when they couldn't. */
  error?: unknown;
  ownerName: string;
  /** The Gallery's search for this thing, "batch=<id>". Without one there is no See all and every photo shows. */
  gallery?: string;
  add?: { ownerType: "batch" | "system" | "vessel" | "equipment" | "node"; ownerId: string; label?: string };
  hideWhenEmpty?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<StripPhoto | null>(null);
  if (hideWhenEmpty && !photos?.length) return null;
  const n = photos?.length ?? 0;
  return (
    <section className="stack-tight" aria-label={strings.photos.title}>
      <div className="section-h">
        <h2>
          {strings.photos.title}
          {n > 0 && (n <= SHOWN || !gallery) && <span className="section-h-count tabular">{n}</span>}
        </h2>
        <span className="section-h-links">
          {gallery && n > SHOWN && <Link to={`/gallery?${gallery}`}>{strings.photos.seeAll(n)}</Link>}
          {add && (
            <button type="button" className="link-button" onClick={() => setAdding(true)}>
              {add.label ?? strings.photos.add}
            </button>
          )}
        </span>
      </div>
      {!photos ? (
        error ? (
          <p className="form-error" role="alert">
            {loadErrorText(error)}
          </p>
        ) : (
          <div className="photo-strip-loading">
            <Skeleton kind="rows" rows={1} />
          </div>
        )
      ) : n > 0 ? (
        <div className="photo-strip">
          {(gallery ? photos.slice(0, SHOWN) : photos).map((p) => (
            <button
              key={p.id}
              type="button"
              className="photo-strip-tile"
              aria-label={p.caption ?? strings.photos.tile(relTime(p.taken_at))}
              onClick={() => setOpen(p)}
            >
              <img src={p.thumb_url} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      ) : (
        <Card>
          <p className="muted small photo-empty">{strings.photos.empty}</p>
        </Card>
      )}
      <PhotoViewerSheet photo={open} ownerName={ownerName} onClose={() => setOpen(null)} />
      {add && (
        <PhotoSheet
          open={adding}
          sub={ownerName}
          ownerType={add.ownerType}
          ownerId={add.ownerId}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}
