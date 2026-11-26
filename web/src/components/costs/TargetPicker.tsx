import type { ShareTarget } from "@rhizel/shared";
import { useState } from "react";
import { useBatches } from "../../api/propagationQueries";
import { useLocations, usePlants, useSpeciesList, useSystems, useVessels } from "../../api/queries";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { Sheet } from "../Sheet";
import { shortDay } from "./rangeWords";

const P = strings.costs.purchases;

/** `sub`: where it is, for the picker; `room`: just its room, for a split's rows. */
export type TargetOption = { type: ShareTarget; id: string; name: string; sub: string; room: string };

/** What a purchase line can be split over: living plants, systems in use, vessels, rooms and active seed batches. */
export function useTargetOptions(): TargetOption[] {
  const plants = usePlants();
  const systems = useSystems();
  const vessels = useVessels();
  const rooms = useLocations();
  const batches = useBatches({ status: "active" });
  const species = useSpeciesList();
  const roomName = (id: string) => rooms.data?.find((r) => r.id === id)?.name ?? "";
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? "";
  const placeOf = (p: NonNullable<typeof plants.data>[number]) => {
    const pl = p.placement;
    if (!pl) return "";
    return [roomName(pl.location_id), pl.type === "site" ? pl.system_name : pl.vessel_name].filter(Boolean).join(" · ");
  };
  return [
    ...(plants.data ?? [])
      .filter((p) => p.status === "alive")
      .map((p) => ({
        type: "plant" as const,
        id: p.id,
        name: p.name,
        sub: placeOf(p),
        room: p.placement ? roomName(p.placement.location_id) : "",
      })),
    ...(systems.data ?? [])
      .filter((s) => s.status !== "retired")
      .map((s) => ({
        type: "system" as const,
        id: s.id,
        name: s.name,
        sub: roomName(s.location_id),
        room: roomName(s.location_id),
      })),
    ...(vessels.data ?? [])
      .filter((v) => v.status === "active")
      .map((v) => ({
        type: "vessel" as const,
        id: v.id,
        name: v.name,
        sub: roomName(v.location_id),
        room: roomName(v.location_id),
      })),
    ...(rooms.data ?? []).map((r) => ({ type: "room" as const, id: r.id, name: r.name, sub: "", room: "" })),
    ...(batches.data ?? []).map((b) => ({
      type: "batch" as const,
      id: b.id,
      name: P.batchName(
        [common(b.species_id), b.cultivar].filter(Boolean).join(" · "),
        shortDay(b.sown_at.slice(0, 10)),
      ),
      sub: "",
      room: roomName(vessels.data?.find((v) => v.id === b.vessel_id)?.location_id ?? ""),
    })),
  ];
}

const GROUPS: ShareTarget[] = ["plant", "system", "vessel", "room", "batch"];

/**
 * Pick plants, systems, vessels, rooms or batches for a split. Each tap adds one (it leaves the list); Done closes.
 */
export function TargetPicker({
  open,
  options,
  exclude,
  onPick,
  onClose,
}: {
  open: boolean;
  options: TargetOption[];
  exclude: readonly string[];
  onPick: (t: TargetOption) => void;
  onClose: () => void;
}) {
  const wide = useWide();
  const [find, setFind] = useState("");
  const q = find.trim().toLowerCase();
  const left = options.filter(
    (o) => !exclude.includes(`${o.type}:${o.id}`) && (!q || `${o.name} ${o.sub}`.toLowerCase().includes(q)),
  );
  return (
    <Sheet open={open} title={P.pickTarget} onClose={onClose} closeLabel={P.done}>
      <div className="field">
        <input aria-label={P.find} placeholder={P.find} value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      {left.length === 0 && <p className="muted small">{P.nothingToPick}</p>}
      <div className="use-pick">
        {GROUPS.map((g) => {
          const mine = left.filter((o) => o.type === g);
          if (mine.length === 0) return null;
          const id = `target-pick-${g}`;
          return (
            <div key={g} role="group" aria-labelledby={id}>
              <div className="use-pick-h" id={id}>
                {P.groups[g]}
              </div>
              {mine.map((o) => (
                <button key={o.id} type="button" className="use-pick-option target-option" onClick={() => onPick(o)}>
                  <span>{o.name}</span>
                  {o.sub && <span className="muted small">{o.sub}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {/* On wide screens the close button is an icon: Done stays a word. */}
      {wide && (
        <button type="button" className="button-main" onClick={onClose}>
          {P.done}
        </button>
      )}
    </Sheet>
  );
}
