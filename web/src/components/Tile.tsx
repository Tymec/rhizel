import type { IconName } from "./icons";
import { Icon } from "./icons";

export type TileStatus = "due" | "soon" | "ok" | "none";
type Props = {
  icon: IconName;
  label: string;
  sub?: string;
  status?: TileStatus;
  onClick: () => void;
  disabled?: boolean;
};

/** Action tile: icon, label, "last done" line; amber dot when due, ring when due soon (UI design §7). */
export function Tile({ icon, label, sub, status = "none", onClick, disabled }: Props) {
  return (
    <button type="button" className="tile" data-status={status} onClick={onClick} disabled={disabled}>
      <Icon name={icon} size={24} />
      <span className="tile-text">
        <b>{label}</b>
        {sub && <small>{sub}</small>}
      </span>
      {(status === "due" || status === "soon") && <span className="tile-mark" aria-hidden="true" />}
    </button>
  );
}
