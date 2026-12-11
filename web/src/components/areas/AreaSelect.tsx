import type { AreaView } from "@rhizel/shared";
import { useState } from "react";
import { useAreas } from "../../api/areaQueries";
import { strings } from "../../strings";
import { SelectField } from "../fields";
import { AreaSheet } from "./AreaSheet";

const NEW = "__new";

/**
 * The Area field of a vessel or system sheet: the room's areas, "No area" and "New area…". A room without areas
 * shows nothing, so rooms that never use areas stay as they were. `value` is an area id, "" for none.
 */
export function AreaSelect({
  locationId,
  roomName,
  value,
  onChange,
}: {
  locationId: string;
  roomName: string;
  value: string;
  onChange: (areaId: string) => void;
}) {
  const areas = useAreas(locationId || undefined);
  const [adding, setAdding] = useState(false);
  // An area just made may not be in the refetched list yet; keep it on offer so the pick shows.
  const [fresh, setFresh] = useState<AreaView | null>(null);
  if (!locationId) return null;
  const list = [...(areas.data ?? [])];
  if (fresh && fresh.location_id === locationId && !list.some((a) => a.id === fresh.id)) list.push(fresh);
  if (list.length === 0) return null;
  return (
    <>
      <SelectField
        label={strings.areas.field}
        value={value}
        onChange={(v) => (v === NEW ? setAdding(true) : onChange(v))}
      >
        <option value="">{strings.areas.noArea}</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        <option value={NEW}>{strings.areas.newAreaOption}</option>
      </SelectField>
      {/* The nested sheet's own form must not submit the sheet it opened from (events bubble through portals). */}
      <div className="area-nested" onSubmit={(e) => e.stopPropagation()}>
        <AreaSheet
          open={adding}
          onClose={() => setAdding(false)}
          locationId={locationId}
          roomName={roomName}
          onSaved={(a) => {
            setFresh(a);
            onChange(a.id);
          }}
        />
      </div>
    </>
  );
}
