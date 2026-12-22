import type { BatchView, HeaterWarms, HeatPlace } from "@rhizel/shared";
import { useState } from "react";
import { useMoveHeat } from "../../api/heatQueries";
import { useBatches } from "../../api/propagationQueries";
import { useSpeciesList, useSystems, useVessels } from "../../api/queries";
import { compareNames } from "../../compareNames";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { shortDay, useDaysSince } from "../care/careWords";
import { reachKey, unkey } from "../gear/reach";
import { errorText, loadErrorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { Skeleton } from "../Skeleton";
import { useToast } from "../Toast";

const S = strings.heat.move;

type Choice = { key: string; name: string; sub: string };

/**
 * Where a movable heater goes: the trays with seeds first, then the other places of its room. The list is the whole
 * of what it warms afterwards, so everything it warms now is in it, ticked.
 */
export function MoveHeatSheet({
  warms,
  locationId,
  roomName,
  onClose,
}: {
  warms: HeaterWarms;
  locationId: string;
  roomName?: string;
  onClose: () => void;
}) {
  const vessels = useVessels({ location_id: locationId });
  const systems = useSystems({ location_id: locationId });
  const batches = useBatches({ status: "active" });
  const species = useSpeciesList();
  const move = useMoveHeat(warms.equipment_id);
  const daysSince = useDaysSince();
  const toast = useToast();
  const wide = useWide();
  const current = new Map(warms.places.map((p) => [reachKey(p.type, p.id), p]));
  // Only what the grower changed: the rest follows what it warms, which can refetch while the sheet is open.
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const ticked = [
    ...[...current.keys()].filter((k) => picked[k] !== false),
    ...Object.keys(picked).filter((k) => picked[k] && !current.has(k)),
  ];

  const lists = [vessels, systems, batches, species];
  const failed = lists.find((q) => q.isError && !q.data);
  const ready = lists.every((q) => q.data !== undefined);

  const sown = (vesselId: string, list: BatchView[]) => list.filter((b) => b.vessel_id === vesselId);
  const traySub = (key: string, mine: BatchView[]) => {
    const kinds = [
      ...new Set(mine.map((b) => species.data?.find((s) => s.id === b.species_id)?.names.common ?? "")),
    ].filter(Boolean);
    const since = current.get(key)?.since;
    // One day only when it is true for every batch in the tray.
    const days = [...new Set(mine.map((b) => Math.max(0, daysSince(b.sown_at))))];
    const day = days.length !== 1 ? null : days[0] === 0 ? S.sownToday : S.day(days[0]!);
    const when = since ? S.onSince(shortDay(since)) : day;
    return [kinds.join(", "), mine.length > 0 ? when : null].filter(Boolean).join(" · ");
  };

  const trays: Choice[] = [];
  const others: Choice[] = [];
  for (const v of vessels.data ?? []) {
    if (v.status !== "active") continue;
    const key = reachKey("vessel", v.id);
    if (v.active_batches > 0) trays.push({ key, name: v.name, sub: traySub(key, sown(v.id, batches.data ?? [])) });
    else others.push({ key, name: v.name, sub: S.plants(strings.propagation.kinds[v.kind], v.display_count) });
  }
  for (const s of systems.data ?? [])
    if (s.status !== "retired") others.push({ key: reachKey("system", s.id), name: s.name, sub: S.system });
  // Anything else it warms now (a single plant) stays in the list, or saving would silently drop it.
  const listed = new Set([...trays, ...others].map((c) => c.key));
  for (const [key, p] of current)
    if (!listed.has(key)) others.push({ key, name: p.name, sub: p.type === "plant" ? S.plant : "" });

  // What it warms now comes first, so it is in sight in a full room.
  const warmFirst = (a: Choice, b: Choice) =>
    Number(current.has(b.key)) - Number(current.has(a.key)) || compareNames(a.name, b.name);
  trays.sort(warmFirst);
  others.sort(warmFirst);

  const nameOf = (key: string) =>
    current.get(key)?.name ?? [...trays, ...others].find((c) => c.key === key)?.name ?? "";
  const added = ticked.filter((k) => !current.has(k)).map(nameOf);
  const removed = [...current.keys()].filter((k) => !ticked.includes(k)).map(nameOf);
  const action = () => {
    if (added.length === 0 && removed.length === 0) return S.keep;
    if (ticked.length === 0) return S.takeOffAll;
    if (added.length > 0 && removed.length > 0)
      return ticked.length === 1 ? S.moveTo(nameOf(ticked[0]!)) : S.moveToMany(ticked.length);
    if (added.length > 0) {
      if (ticked.length === 1) return S.moveTo(added[0]!);
      return added.length === 1 ? S.warmToo(added[0]!) : S.warmMany(added.length);
    }
    return removed.length === 1 ? S.takeOne(removed[0]!) : S.takeMany(removed.length);
  };

  const save = () => {
    const toPlaces = (keys: string[]) => keys.map((k) => unkey(k) as HeatPlace);
    const list = ticked.map(nameOf);
    move.mutate(
      { places: toPlaces(ticked), was: toPlaces([...current.keys()]) },
      {
        onSuccess: () => {
          toast.show(S.moved(warms.name, list));
          onClose();
        },
      },
    );
  };

  const group = (label: string, choices: Choice[]) =>
    choices.length > 0 && (
      <section className="kit-card" aria-label={label}>
        <h3 className="card-group-label">{label}</h3>
        {choices.map((c) => (
          <label key={c.key} className="kit-row select-row">
            <input
              type="checkbox"
              checked={ticked.includes(c.key)}
              onChange={(e) => setPicked({ ...picked, [c.key]: e.target.checked })}
            />
            <span className="kit-row-main">
              <span className="kit-row-title">{c.name}</span>
              {c.sub && <span className="kit-row-sub">{c.sub}</span>}
            </span>
          </label>
        ))}
      </section>
    );

  return (
    <Sheet open title={S.title(warms.name)} sub={S.sub} onClose={onClose} closeLabel={strings.actions.cancel}>
      {failed ? (
        <p className="form-error" role="alert">
          {loadErrorText(failed.error)}
        </p>
      ) : !ready ? (
        <Skeleton kind="rows" rows={3} />
      ) : (
        // One block: as items of the sheet's own grid the cards would shrink and clip instead of scrolling.
        <div className="stack">
          {group(S.trays, trays)}
          {group(S.others(roomName ?? S.thisRoom), others)}
          {removed.length > 0 && <p className="muted small">{S.comesOff(removed)}</p>}
        </div>
      )}
      {move.error && (
        <p className="form-error" role="alert">
          {errorText(move.error)}
        </p>
      )}
      <SheetFooter>
        {wide && (
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
        )}
        <button
          type="button"
          className="button-main"
          disabled={!ready || move.isPending || (added.length === 0 && removed.length === 0)}
          onClick={save}
        >
          {action()}
        </button>
      </SheetFooter>
    </Sheet>
  );
}
