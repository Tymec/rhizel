import type { PlacementTarget, PlantView } from "@rhizel/shared";
import { useMemo, useState } from "react";
import { useMovePlant } from "../../api/plantQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { errorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { SpotPicker, usePickerRooms } from "../../components/SpotPicker";
import { placeLabel } from "../../components/spotPicker";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";

const currentTarget = (p: PlantView): PlacementTarget | null =>
  !p.placement
    ? null
    : p.placement.type === "site"
      ? { type: "site", id: p.placement.site_id }
      : { type: "vessel", id: p.placement.vessel_id };

/** Move dialog/sheet with the three-step picker (UI design §11.7). */
export function MoveSheet({
  p,
  onClose,
  onDone,
}: {
  p: PlantView;
  onClose: () => void;
  onDone: (emptied: { id: string; name: string } | null) => void;
}) {
  const move = useSingleFlight(useMovePlant(p.id));
  const toast = useToast();
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new placement changes the target
  const current = useMemo(() => currentTarget(p), [p.placement]);
  const [target, setTarget] = useState<PlacementTarget | null>(current);
  const rooms = usePickerRooms(current);
  const same = (target?.type ?? null) === (current?.type ?? null) && (target?.id ?? null) === (current?.id ?? null);
  const submit = () =>
    move.mutate(target, {
      onSuccess: (r) => {
        toast.show(strings.plant.toasts.moved);
        onDone(r.emptied_vessel);
      },
    });
  const disabled = same || move.isPending;
  const footer = (
    <>
      {move.error && (
        <p className="form-error" role="alert">
          {errorText(move.error)}
        </p>
      )}
      <span className="move-foot-to">
        {target === null ? (
          <b>{strings.picker.takeOut}</b>
        ) : (
          <>
            <span className="muted">{strings.picker.to} </span>
            <b>{rooms ? placeLabel(rooms, target) : ""}</b>
          </>
        )}
      </span>
      <button type="button" className="button-main" disabled={disabled} onClick={submit}>
        {target === null ? strings.picker.takeOutShort : strings.picker.moveHere}
      </button>
    </>
  );
  return (
    <Sheet
      open
      title={strings.plant.moveTitleOf(p.name)}
      sub={rooms ? strings.plant.nowIn(placeLabel(rooms, current)) : undefined}
      onClose={onClose}
      size="wide"
      footer={footer}
    >
      <SpotPicker value={target} current={current} onChange={setTarget} />
    </Sheet>
  );
}
