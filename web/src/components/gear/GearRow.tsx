import { BADGE_KINDS, type BadgeKind, type GearBadge, type HeatedBy } from "@rhizel/shared";
import { strings } from "../../strings";
import { Icon, type IconName } from "../icons";

const ICON: Record<BadgeKind, IconName> = {
  light: "sun",
  heater: "flame",
  air_pump: "wind",
  pump: "water",
  fan: "fan",
};
/** On cards and rows, past three kinds the rest become "+2". A page shows them all. */
const SHOWN = 3;
/** The section a tappable row opens: "What affects it" (AffectsCard). */
export const AFFECTS_ID = "what-affects";

/** What the server sends on a system, vessel, batch or plant view. */
type Thing = { gear?: GearBadge[]; heated?: HeatedBy | null };
/** A thing's own page shows everything reaching it; cards and rows leave out whole-room equipment. */
export type GearScope = "card" | "page";

export function shownGear({ gear, heated }: Thing, scope: GearScope): GearBadge[] {
  // Data cached from an older server has only `heated`, which never counts a whole-room heater.
  const list: GearBadge[] =
    gear ??
    (heated
      ? [
          {
            equipment_id: heated.equipment_id,
            kind: "heater",
            name: heated.name,
            whole_room: false,
            off: false,
            setpoint_c: heated.setpoint_c,
          },
        ]
      : []);
  return scope === "page" ? list : list.filter((g) => !g.whole_room);
}

function openAffects() {
  const section = document.getElementById(AFFECTS_ID);
  if (!section) return;
  // On a phone the plant page keeps it inside a closed fold.
  const fold = section.closest("details");
  if (fold) fold.open = true;
  section.scrollIntoView?.({ block: "start" });
  section.focus({ preventScroll: true });
}

/**
 * The equipment reaching something, one small icon per kind, a heater with its set point. `opens`: it is a button to
 * the page's "What affects it", which names each device. Nothing without gear.
 */
export function GearRow({ thing, scope, opens }: { thing: Thing; scope: GearScope; opens?: boolean }) {
  const list = shownGear(thing, scope);
  const kinds = BADGE_KINDS.flatMap((kind) => {
    const mine = list.filter((g) => g.kind === kind);
    if (mine.length === 0) return [];
    // The list is nearest first, so a thing's own heater's set point wins over one further off.
    const setpoint = mine[0]!.setpoint_c;
    const off = mine.every((g) => g.off);
    const probe = mine.some((g) => g.equipment_id === thing.heated?.equipment_id)
      ? (thing.heated?.probe_c ?? null)
      : null;
    const title = strings.gearBadges.title(
      mine.map((g) => g.name),
      probe,
      off,
    );
    return [{ kind, setpoint, off, title }];
  });
  if (kinds.length === 0) return null;
  const max = scope === "page" ? kinds.length : SHOWN;
  const words = kinds
    .map((k, i) => {
      const name = strings.gear.kinds[k.kind];
      return strings.gearBadges.item(i === 0 ? name : name.toLowerCase(), k.setpoint, k.off);
    })
    .join(", ");
  const icons = (
    <>
      {kinds.slice(0, max).map((k) => (
        <span key={k.kind} className={k.off ? "gear-item gear-off" : "gear-item"} data-kind={k.kind} title={k.title}>
          <Icon name={ICON[k.kind]} size={15} />
          {k.setpoint !== null && <span>{strings.gearBadges.setpoint(k.setpoint)}</span>}
        </span>
      ))}
      {kinds.length > max && (
        <span
          className="gear-item"
          title={kinds
            .slice(max)
            .map((k) => k.title)
            .join(", ")}
        >
          {strings.gearBadges.more(kinds.length - max)}
        </span>
      )}
    </>
  );
  return opens ? (
    <button
      type="button"
      className="gear-row gear-row-open"
      aria-label={strings.gearBadges.opens(words)}
      onClick={openAffects}
    >
      {icons}
    </button>
  ) : (
    <span className="gear-row" role="img" aria-label={words}>
      {icons}
    </span>
  );
}
