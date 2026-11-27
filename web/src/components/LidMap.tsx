import { type Layout, type PlantIconName, type PlantView, siteKeys, siteLabel } from "@rhizel/shared";
import { Link } from "react-router";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { PlantGlyph } from "./icons";

export type Occupant = {
  id: string;
  name: string;
  icon: PlantIconName;
  photoUrl?: string | null;
  /** Settling in after a repot or a new medium: a sage ring on its spot. */
  settling?: boolean;
};

/** Plants per site key, for the lid maps. */
export function occupantsBySite(
  plants: PlantView[] | undefined,
  systemId: string,
  iconOf: (speciesId: string) => PlantIconName,
) {
  const out: Record<string, Occupant[]> = {};
  for (const p of plants ?? []) {
    if (p.placement?.type !== "site" || p.placement.system_id !== systemId) continue;
    const key = p.placement.site_key;
    out[key] ??= [];
    out[key].push({
      id: p.id,
      name: p.name,
      icon: iconOf(p.species.id),
      photoUrl: p.photo_thumb,
      settling: !!p.recovery,
    });
  }
  return out;
}

type Props = {
  layout: Layout;
  occupants: Record<string, Occupant[]>;
  /** Active site keys; defaults to every key of the layout. */
  keys?: string[];
  here?: string;
  size: "full" | "mini";
  /** Omit the "N of M spots used" caption inside the card when a parent section header displays it. */
  hideCaption?: boolean;
  linkTo?: (plantId: string) => string;
  /** Makes empty spots tappable (full size only). */
  onEmpty?: (siteKey: string) => void;
};

/** The lid seen from above: one hole per site (UI design §6.5). */
export function LidMap({
  layout,
  occupants,
  keys,
  here,
  size,
  hideCaption = false,
  linkTo = (id) => `/plants/${id}`,
  onEmpty,
}: Props) {
  const wide = useWide();
  const all = keys ?? siteKeys(layout);
  const cols = layout.type === "grid" ? layout.cols : 1;
  const rows = layout.type === "grid" ? layout.rows : 1;
  const mini = size === "mini";
  const miniBox = wide ? 84 : 50;
  const miniGap = wide ? 5 : 3;
  const maxDim = Math.max(rows, cols);
  const hole = mini ? Math.min(wide ? 24 : 16, Math.floor((miniBox - miniGap * (maxDim - 1)) / maxDim)) : 52;
  const used = all.filter((k) => occupants[k]?.length).length;

  return (
    <div className={`lid lid-${size}`} aria-hidden={mini ? "true" : undefined}>
      <div className="lid-grid" style={{ gridTemplateColumns: `repeat(${cols}, ${hole}px)`, gap: mini ? miniGap : 12 }}>
        {all.map((key) => {
          const first = occupants[key]?.[0];
          const label = siteLabel(layout, key);
          const style = { width: hole, height: hole };
          if (!first) {
            const name = `${label || strings.lid.spot}, ${strings.lid.empty}`;
            if (onEmpty && !mini)
              return (
                <button
                  key={key}
                  type="button"
                  className="hole hole-empty hole-add"
                  style={style}
                  aria-label={name}
                  onClick={() => onEmpty(key)}
                />
              );
            if (mini) return <span key={key} className="hole hole-empty" style={style} />;
            return <span key={key} className="hole hole-empty" style={style} role="img" aria-label={name} />;
          }
          const cls = `hole hole-full${first.id === here ? " hole-here" : ""}${first.settling ? " hole-settling" : ""}`;
          const glyph = <PlantGlyph name={first.icon} size={Math.round(hole * 0.56)} />;
          if (mini)
            return (
              <span key={key} className={cls} style={style}>
                {glyph}
              </span>
            );
          return (
            <Link
              key={key}
              to={linkTo(first.id)}
              className={cls}
              style={style}
              aria-label={[first.name, label, first.settling && strings.settling.title.toLowerCase()]
                .filter(Boolean)
                .join(" · ")}
            >
              {glyph}
            </Link>
          );
        })}
      </div>
      {!mini && !hideCaption && <div className="lid-caption">{strings.lid.used(used, all.length)}</div>}
    </div>
  );
}
