import { type GalleryKind, type GalleryOwnerRef, type GalleryPhoto, relTime, todayIn } from "@rhizel/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useSettings } from "../api/careQueries";
import { filterFromParams, filterToSearch, type GalleryFilter, useGallery } from "../api/galleryQueries";
import { TimelapsesSection } from "../components/cameras/TimelapsesSection";
import { Icon } from "../components/icons";
import { Card, TopBar } from "../components/kit";
import { GalleryPicker } from "../components/photos/GalleryPicker";
import { PhotoViewerSheet } from "../components/photos/PhotoViewerSheet";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";
import { useWide } from "../useWide";

const T = strings.gallery;
const P = strings.photos;

/** Where a thing lives in the app. */
const ownerPath = (o: { type: GalleryKind; id: string }) =>
  `/${{ plant: "plants", batch: "batches", system: "systems", vessel: "vessels" }[o.type]}/${o.id}`;

const ownerName = (o: GalleryOwnerRef) => o.name || T.kindOne[o.type];

type Month = { ym: string; photos: GalleryPhoto[] };

export function Gallery() {
  const wide = useWide();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const filter = filterFromParams(params);
  const log = useGallery(filter);
  // Months are the Settings time zone's, as the server counts them: wait for it (the browser's only stands in if
  // Settings can't be read at all).
  const settings = useSettings();
  const tz = settings.data?.timezone;
  const zoning = settings.isPending;
  const [viewing, setViewing] = useState<GalleryPhoto | null>(null);
  const [picking, setPicking] = useState(false);

  const first = log.data?.pages[0];
  /** The last filter's photos, still on screen while this one's load. */
  const stale = log.isPlaceholderData;
  const total = first?.total;
  const filtered = Object.keys(filter).length > 0;
  /** The one thing the address asks for (never the last filter's, while its photos are still showing). */
  const shown = first?.filter_owner ?? null;
  const owner = shown && filter[shown.type] === shown.id ? shown : null;

  const months = useMemo(() => {
    const out: Month[] = [];
    if (zoning) return out;
    for (const p of log.data?.pages.flatMap((pg) => pg.photos) ?? []) {
      const ym = todayIn(tz, new Date(p.taken_at)).slice(0, 7);
      if (out.at(-1)?.ym !== ym) out.push({ ym, photos: [] });
      out.at(-1)?.photos.push(p);
    }
    return out;
  }, [log.data, tz, zoning]);
  const counts = useMemo(
    () => Object.assign({}, ...(log.data?.pages.map((p) => p.months) ?? [])) as Record<string, number>,
    [log.data],
  );

  // Dropping the filter removes the button that did it: once every photo is there, the keyboard's place moves to
  // the control that replaces it (or the page heading when there is none), instead of falling off the page.
  const page = useRef<HTMLElement>(null);
  const refocus = useRef(false);
  const clear = () => {
    refocus.current = true;
    navigate("/gallery", { replace: true });
  };
  useEffect(() => {
    if (!refocus.current || filtered || stale || log.isPending) return;
    refocus.current = false;
    // Something else took the focus meanwhile (the picker, a photo): leave it there.
    if (document.activeElement && document.activeElement !== document.body) return;
    const button = page.current?.querySelector<HTMLElement>(".gallery-filter button");
    const heading = page.current?.querySelector<HTMLElement>("h1");
    if (!button && heading && !heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    (button ?? heading)?.focus();
  });
  const openPicker = () => setPicking(true);
  const pick = (f: GalleryFilter) => {
    setPicking(false);
    const search = filterToSearch(f);
    navigate(`/gallery${search ? `?${search}` : ""}`, { replace: true });
  };

  const showAll = (
    <button type="button" className="link-button" onClick={clear}>
      {T.showAll}
    </button>
  );

  const emptyText = owner ? T.noneOf(ownerName(owner)) : filter.kind ? T.noneOfKind[filter.kind] : T.noneAtAll;

  const loading = log.isPending || zoning;
  const body = log.isError ? (
    <>
      <p className="form-error" role="alert">
        {loadErrorText(log.error)}
      </p>
      {filtered && showAll}
    </>
  ) : loading ? (
    <Skeleton kind="rows" rows={4} />
  ) : months.length === 0 ? (
    <>
      <Card>
        <p className="muted small photo-empty">{emptyText}</p>
      </Card>
      {filtered && showAll}
    </>
  ) : (
    <>
      {months.map((m) => {
        const label = T.monthLabel(m.ym);
        return (
          <section key={m.ym} className="stack-tight gallery-month" aria-label={label}>
            <h2 className="step-h tabular">{T.month(label, counts[m.ym] ?? m.photos.length)}</h2>
            <div className="gallery-grid">
              {m.photos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="gallery-tile"
                  aria-label={p.caption ?? P.tile(relTime(p.taken_at))}
                  onClick={() => setViewing(p)}
                >
                  <img src={p.thumb_url} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        );
      })}
      {log.hasNextPage && (
        <button
          type="button"
          className="button-soft"
          disabled={log.isFetchingNextPage}
          onClick={() => void log.fetchNextPage()}
        >
          {T.showOlder}
        </button>
      )}
    </>
  );

  /** The one filter control: "All photos" with a down arrow, or the removable chip. */
  const control =
    filter.kind || owner ? (
      <span className="gallery-chip">
        <button type="button" className="gallery-chip-main" onClick={openPicker}>
          {owner ? (
            <>
              <small>{T.kindOne[owner.type]}</small> {ownerName(owner)}
            </>
          ) : (
            filter.kind && T.kindChip[filter.kind]
          )}
        </button>
        <button type="button" className="gallery-chip-x" aria-label={T.clear} onClick={clear}>
          <Icon name="close" size={14} />
        </button>
      </span>
    ) : !filtered && total !== undefined && total > 0 ? (
      <button type="button" className="gallery-chip gallery-chip-all" onClick={openPicker}>
        {T.allPhotos}
        <Icon name="down" size={14} />
      </button>
    ) : null;

  return (
    <section ref={page} className={`page page-narrow stack gallery-page${stale ? " is-stale" : ""}`}>
      {owner ? (
        <TopBar backTo={ownerPath(owner)} backLabel={ownerName(owner)} title={T.title} />
      ) : (
        !wide && <TopBar backTo="/more" backLabel={strings.more.title} />
      )}
      <header className="page-head">
        <div className="page-head-main">
          <h1>{T.title}</h1>
          {total !== undefined && <p className="muted tabular">{T.count(total)}</p>}
        </div>
      </header>
      {/* The line keeps its height while loading; with nothing to filter (no photos, a thing that is gone) it goes. */}
      {(control || loading || stale) && <div className="gallery-filter">{control}</div>}
      {/* Only on the whole gallery: a filter asks for one thing's photos. */}
      {!filtered && <TimelapsesSection />}
      {body}
      <GalleryPicker open={picking} filter={filter} onPick={pick} onClose={() => setPicking(false)} />
      <PhotoViewerSheet
        photo={viewing}
        ownerName={viewing ? ownerName(viewing.owner) : ""}
        owner={
          // No name means the thing is gone: there is nothing to open.
          viewing?.owner.name ? { name: viewing.owner.name, to: ownerPath(viewing.owner) } : undefined
        }
        onClose={() => setViewing(null)}
      />
    </section>
  );
}
