import { useAreas } from "../../api/areaQueries";
import { usePlants, useSystems, useVessels } from "../../api/queries";
import { type RoomThings, roomThings } from "./reach";

/** What a room has that a device can reach: its areas, systems, vessels and placed plants. `ready` once all loaded. */
export function useRoomThings(locationId: string): { things: RoomThings; ready: boolean } {
  const areas = useAreas(locationId);
  const systems = useSystems({ location_id: locationId });
  const vessels = useVessels({ location_id: locationId });
  const plants = usePlants({ location_id: locationId });
  const ready = [systems, vessels, plants].every((q) => q.data !== undefined);
  // The areas list is optional: a failed load reads as a room without areas.
  return {
    things: roomThings(areas.data ?? [], systems.data ?? [], vessels.data ?? [], plants.data ?? [], locationId),
    ready: ready && !areas.isPending,
  };
}
