import type { AffectsEntry, EquipmentView, ServeTarget } from "@rhizel/shared";
import { useState } from "react";
import { useAffects, useEquipment } from "../../api/gearQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { loadErrorText } from "../SaveForm";
import { EquipmentSheet } from "./EquipmentSheet";

const S = strings.gear.affects;
const E = strings.gear.equipment;

/** "Light · 45 W · Grow shelf": what it is, its power, and why it reaches this (the whole room, or the thing's name). */
const lineOf = (a: AffectsEntry) =>
  [
    strings.gear.kinds[a.equipment.kind],
    a.equipment.watts ? E.watts(a.equipment.watts) : null,
    a.via === "room" ? S.wholeRoom : a.via_name,
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * What affects a plant, system or vessel: the devices that reach it now and why (its area, the thing itself, the
 * whole room). A light a plant or tray sits beside gets a Beside badge. Hidden when nothing reaches it, unless the
 * grower can add equipment from here.
 */
export function AffectsCard({
  type,
  id,
  locationId,
  roomName,
  canAdd,
  canEdit,
}: {
  type: ServeTarget;
  id: string;
  locationId?: string;
  roomName?: string;
  canAdd: boolean;
  canEdit: boolean;
}) {
  const list = useAffects(type, id);
  // The full records, for the edit sheet (retired ones too: a stopped device still names what it reached).
  const gear = useEquipment({ location_id: locationId ?? "", include_retired: true }, Boolean(locationId));
  // The thing being edited stays until the sheet has closed, so its title doesn't flip while it slides away.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<EquipmentView | undefined>();
  const openSheet = (e?: EquipmentView) => {
    setEditing(e);
    setSheetOpen(true);
  };
  if (list.isPending) return <span className="skel skel-gear" aria-hidden="true" />;
  if (!list.data && !list.isError) return null;
  if (list.data?.length === 0 && !canAdd) return null;
  const entries = list.data ?? [];
  const edit =
    canEdit && locationId ? (equipmentId: string) => gear.data?.find((e) => e.id === equipmentId) : undefined;
  return (
    <section className="stack-tight" aria-label={S.title}>
      <div className="section-h">
        <h2>{S.title}</h2>
        {canAdd && locationId && (
          <button type="button" className="link-button settings-add" onClick={() => openSheet()}>
            <Icon name="plus" size={16} />
            {E.add}
          </button>
        )}
      </div>
      <Card>
        {list.isError && (
          <p className="form-error gear-pad" role="alert">
            {loadErrorText(list.error)}
          </p>
        )}
        {list.data?.length === 0 && <p className="muted small gear-pad">{S.none}</p>}
        {entries.map((a) => {
          const full = edit?.(a.equipment.id);
          return (
            <Row
              key={`${a.equipment.id}:${a.via}:${a.via_name}`}
              title={
                <>
                  {a.equipment.name}
                  {a.position === "beside" && <span className="badge badge-plain affects-badge">{S.beside}</span>}
                </>
              }
              sub={lineOf(a)}
              onClick={full ? () => openSheet(full) : undefined}
              chevron={Boolean(full)}
            />
          );
        })}
      </Card>
      {locationId && (
        <EquipmentSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          locationId={locationId}
          roomName={roomName}
          equipment={editing}
          preServe={canAdd ? { type, id } : undefined}
        />
      )}
    </section>
  );
}
