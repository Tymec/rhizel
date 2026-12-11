import { GALLERY_KINDS, type GalleryKind, relTime } from "@rhizel/shared";
import { useEffect, useState } from "react";
import { type GalleryFilter, useGalleryOwners } from "../../api/galleryQueries";
import { normalize } from "../../search";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { TextField } from "../fields";
import { Card, Row, Segmented } from "../kit";
import { loadErrorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Skeleton } from "../Skeleton";

const T = strings.gallery;
type Segment = "all" | GalleryKind;
const SEGMENTS: Segment[] = ["all", ...GALLERY_KINDS];
/** More things than this and the list gets a search box. */
const SEARCH_ABOVE = 8;

/** The kind the filter is about: a kind, or the kind of the one thing. */
const segmentOf = (f: GalleryFilter): Segment =>
  f.kind ?? (["plant", "batch", "system", "vessel"] as const).find((t) => f[t]) ?? "all";

/** "Show photos of": everything, a kind, or one thing that has photos. Picking a row applies it at once. */
export function GalleryPicker({
  open,
  filter,
  onPick,
  onClose,
}: {
  open: boolean;
  filter: GalleryFilter;
  onPick: (f: GalleryFilter) => void;
  onClose: () => void;
}) {
  const wide = useWide();
  const owners = useGalleryOwners(open);
  const [segment, setSegment] = useState<Segment>(segmentOf(filter));
  const [q, setQ] = useState("");
  const none = segmentOf(filter) === "all";
  // Each time it opens it starts on what the page shows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only opening resets it, not the filter changing under it.
  useEffect(() => {
    if (!open) return;
    setSegment(segmentOf(filter));
    setQ("");
  }, [open]);

  const data = owners.data;
  const things = data && segment !== "all" ? data.owners.filter((o) => o.type === segment) : [];
  const shown = q.trim() ? things.filter((o) => normalize(o.name || T.kindOne[o.type]).includes(normalize(q))) : things;

  let body = null;
  if (owners.isPending) body = <Skeleton kind="rows" rows={4} />;
  else if (owners.isError || !data)
    body = (
      <p className="form-error" role="alert">
        {loadErrorText(owners.error)}
      </p>
    );
  else if (segment === "all")
    body = (
      <>
        <p className="muted small">{T.allHint}</p>
        <Card>
          <Row
            title={T.allPhotos}
            side={<span className="tabular">{data.total}</span>}
            onClick={() => onPick({})}
            current={none}
          />
        </Card>
      </>
    );
  else
    body = (
      <>
        {things.length > SEARCH_ABOVE && <TextField label={T.search} value={q} onChange={setQ} />}
        <Card>
          <Row
            title={T.kindAll[segment]}
            side={<span className="tabular">{data.kinds[segment]}</span>}
            onClick={() => onPick({ kind: segment })}
            current={filter.kind === segment}
          />
          {shown.map((o) => (
            <Row
              key={o.id}
              lead={<img className="gallery-pick-thumb" src={o.thumb_url} alt="" loading="lazy" />}
              title={o.name || T.kindOne[o.type]}
              sub={T.ownerSub(o.active ? null : T.status[o.type], relTime(o.newest_at))}
              side={<span className="tabular">{o.count}</span>}
              onClick={() => onPick({ [o.type]: o.id })}
              current={filter[o.type] === o.id}
            />
          ))}
        </Card>
        {things.length > 0 && <p className="muted small">{T.listHint}</p>}
      </>
    );

  return (
    <Sheet open={open} title={T.pickTitle} closeLabel={strings.actions.close} onClose={onClose}>
      {/* On a phone the sheet opens on the list, not the search field, so the keyboard stays down until asked for. */}
      <div className="stack gallery-picker" tabIndex={-1} data-autofocus={wide ? undefined : true}>
        <Segmented
          label={T.pickTitle}
          value={segment}
          options={SEGMENTS.map((s) => ({ value: s, label: T.kinds[s] }))}
          onChange={setSegment}
        />
        {body}
      </div>
    </Sheet>
  );
}
