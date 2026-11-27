import type { PlacementTarget, PlantView } from "@rhizel/shared";
import { useMemo, useState } from "react";
import { useMovePlant } from "../../api/plantQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { errorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { SpotPicker, usePickerRooms } from "../../components/SpotPicker";
import { locate, placeLabel } from "../../components/spotPicker";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { useWide } from "../../useWide";

export const currentTarget = (p: PlantView): PlacementTarget | null =>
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
  const wide = useWide();
  const move = useSingleFlight(useMovePlant(p.id));
  const toast = useToast();
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new placement changes the target
  const current = useMemo(() => currentTarget(p), [p.placement]);
  const [target, setTarget] = useState<PlacementTarget | null>(current);
  const rooms = usePickerRooms(current);
  const same = (target?.type ?? null) === (current?.type ?? null) && (target?.id ?? null) === (current?.id ?? null);
  const at = rooms ? locate(rooms, target) : null;
  const short = target === null ? strings.picker.takeOut : (at?.spot?.label ?? at?.container.name ?? "");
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
      {wide ? (
        <div className="move-foot">
          <span className="move-foot-to ellipsis">
            {target === null ? (
              <b>{strings.picker.takeOut}</b>
            ) : (
              <>
                <span className="muted">{strings.picker.to} </span>
                <b>{rooms ? placeLabel(rooms, target) : ""}</b>
              </>
            )}
          </span>
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
          <button type="button" className="button-main" disabled={disabled} onClick={submit}>
            {strings.picker.moveHere}
          </button>
        </div>
      ) : (
        <div className="move-foot-phone">
          <span className="move-foot-to ellipsis">
            {target === null ? (
              <b>{strings.picker.takeOut}</b>
            ) : (
              <>
                <span className="muted">{strings.picker.to} </span>
                <b>{short}</b>
              </>
            )}
          </span>
          <button type="button" className="button-main" disabled={disabled} onClick={submit}>
            {target === null ? strings.picker.takeOutShort : strings.picker.moveHere}
          </button>
        </div>
      )}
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
