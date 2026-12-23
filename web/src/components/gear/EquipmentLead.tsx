import type { EquipmentKind } from "@rhizel/shared";
import { Icon, type IconName } from "../icons";

const KIND_ICON: Record<EquipmentKind, IconName> = {
  light: "reading",
  pump: "water",
  air_pump: "mist",
  fan: "turn",
  heater: "flame",
  camera: "photo",
  tool: "calibrate",
  other: "settings",
};

/** The lead of an equipment row: its newest photo, else its kind's icon on a soft tile (same slot as a plant's). */
export function EquipmentLead({
  kind,
  name,
  photoUrl,
}: {
  kind: EquipmentKind;
  name: string;
  photoUrl: string | null;
}) {
  return (
    <span className="plant-icon plant-icon-46">
      {photoUrl ? (
        <img src={photoUrl} alt={name} loading="lazy" />
      ) : (
        <span className="plant-icon-glyph" aria-hidden="true">
          <Icon name={KIND_ICON[kind]} size={26} />
        </span>
      )}
    </span>
  );
}
