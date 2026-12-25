import { GUIDE_TARGETS, type GuideListItem, type GuideTarget } from "@rhizel/shared";
import { useState } from "react";
import { useAreas } from "../../api/areaQueries";
import { useEquipment } from "../../api/gearQueries";
import { useNodes } from "../../api/nodeQueries";
import { useLocations, usePlants, useSpeciesList, useSystems, useVessels } from "../../api/queries";
import { normalize } from "../../search";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { TextField } from "../fields";
import { Card, GroupHeader, Row } from "../kit";
import { loadErrorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { Skeleton } from "../Skeleton";
import { coversLabel } from "./words";

const S = strings.guides;
export type Covers = GuideListItem["covers"];

/**
 * Every thing a guide can cover, from the lists the other pages use. `pending` and `error` are those lists' state:
 * all of them, or only the one `target` is in.
 */
export function useCoversOptions(target?: GuideTarget) {
  const queries = {
    plant: usePlants(),
    species: useSpeciesList(),
    location: useLocations(),
    area: useAreas(),
    system: useSystems(),
    vessel: useVessels(),
    equipment: useEquipment(),
    node: useNodes(),
  };
  const { data: plants } = queries.plant;
  const { data: species } = queries.species;
  const { data: rooms } = queries.location;
  const { data: areas } = queries.area;
  const { data: systems } = queries.system;
  const { data: vessels } = queries.vessel;
  const { data: equipment } = queries.equipment;
  const { data: nodes } = queries.node;
  const asked = target ? [queries[target]] : Object.values(queries);
  const of = <T extends { id: string }>(type: GuideTarget, list: T[] | undefined, name: (t: T) => string) =>
    (list ?? []).map((t) => ({ type, id: t.id, name: name(t) }));
  const by: Record<GuideTarget, Covers[]> = {
    plant: of(
      "plant",
      plants?.filter((p) => p.status === "alive"),
      (p) => p.name,
    ),
    species: of("species", species, (s) => s.names.common),
    location: of("location", rooms, (r) => r.name),
    area: of("area", areas, (a) => a.name),
    system: of(
      "system",
      systems?.filter((s) => s.status !== "retired"),
      (s) => s.name,
    ),
    vessel: of(
      "vessel",
      vessels?.filter((v) => v.status === "active"),
      (v) => v.name,
    ),
    equipment: of(
      "equipment",
      equipment?.filter((e) => e.status !== "retired"),
      (e) => e.name,
    ),
    node: of("node", nodes, (n) => n.name ?? n.id),
  };
  return {
    options: GUIDE_TARGETS.flatMap((t) => by[t].sort((a, b) => a.name!.localeCompare(b.name!))),
    pending: asked.some((q) => q.isPending),
    error: asked.find((q) => q.error && !q.data)?.error ?? null,
  };
}

export function CoversPicker({
  open,
  value,
  onPick,
  onClose,
}: {
  open: boolean;
  value: Covers | null;
  onPick: (c: Covers) => void;
  onClose: () => void;
}) {
  const wide = useWide();
  return (
    <Sheet open={open} title={S.fieldCovers} closeLabel={strings.actions.cancel} onClose={onClose}>
      {open && <PickerBody value={value} onPick={onPick} wide={wide} />}
    </Sheet>
  );
}

function PickerBody({ value, onPick, wide }: { value: Covers | null; onPick: (c: Covers) => void; wide: boolean }) {
  const { options, pending, error } = useCoversOptions();
  const [q, setQ] = useState("");
  if (pending) return <Skeleton kind="rows" rows={4} />;
  const needle = normalize(q.trim());
  const shown = options.filter((o) => normalize(coversLabel(o)).includes(needle));
  return (
    // On a phone the sheet opens on the list, so the keyboard stays down until the search is asked for.
    <div className="stack" tabIndex={-1} data-autofocus={wide ? undefined : true}>
      {error && (
        <p className="form-error" role="alert">
          {loadErrorText(error)}
        </p>
      )}
      <TextField label={S.pickSearch} value={q} onChange={setQ} />
      {GUIDE_TARGETS.map((type) => {
        const group = shown.filter((o) => o.type === type);
        if (!group.length) return null;
        return (
          <section key={type} className="stack-tight" aria-label={S.kind[type]}>
            <GroupHeader title={S.kind[type]} />
            <Card>
              {group.map((o) => (
                <Row
                  key={o.id}
                  title={coversLabel(o)}
                  onClick={() => onPick(o)}
                  current={value?.type === o.type && value.id === o.id}
                />
              ))}
            </Card>
          </section>
        );
      })}
      {!shown.length && <p className="muted small">{S.pickNone}</p>}
    </div>
  );
}
