import type { AreaKind } from "@rhizel/shared";
import { Icon, type IconName } from "../icons";

const ICONS: Record<AreaKind, IconName> = {
  shelf: "area_shelf",
  table: "area_table",
  windowsill: "area_windowsill",
  floor: "area_floor",
  other: "area_other",
};

/** The icon of an area's kind, or the dashed circle for "not in an area" (null). The name always sits beside it. */
export function AreaKindIcon({ kind, size = 20 }: { kind: AreaKind | null; size?: number }) {
  return <Icon name={kind ? (ICONS[kind] ?? "area_other") : "area_none"} size={size} />;
}
