import type { HeaterWarms, VesselView } from "@rhizel/shared";
import { useState } from "react";
import { usePutOnHeat, useTakeOffHeat, useTrayHeat } from "../../api/heatQueries";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { errorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { useToast } from "../Toast";

const S = strings.heat.tray;

/** Put on heat or Take off heat, in the heading of a tray's "What affects it". */
export function TrayHeatAction({ vessel }: { vessel: Pick<VesselView, "id" | "name"> }) {
  const heat = useTrayHeat(vessel.id);
  const takeOff = useTakeOffHeat(vessel.id);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  if (!heat.data || (heat.data.on.length === 0 && heat.data.heaters.length === 0)) return null;
  const on = heat.data.on.length > 0;
  return (
    <>
      <button
        type="button"
        className="link-button settings-add"
        // Not disabled: that would drop the keyboard focus, and the button stays to say the opposite.
        aria-disabled={takeOff.isPending}
        onClick={() => {
          if (takeOff.isPending) return;
          if (!on) return setOpen(true);
          takeOff.mutate(undefined, {
            onSuccess: () => toast.show(S.off),
            onError: (err) => toast.show(errorText(err)),
          });
        }}
      >
        {on ? S.takeOff : S.put}
      </button>
      {open && <PutOnHeatSheet vessel={vessel} heaters={heat.data.heaters} onClose={() => setOpen(false)} />}
    </>
  );
}

/** One mat is a yes or no; with several, pick one. Moving it takes it off what it warms; both keeps that too. */
function PutOnHeatSheet({
  vessel,
  heaters,
  onClose,
}: {
  vessel: Pick<VesselView, "id" | "name">;
  heaters: HeaterWarms[];
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(heaters[0]?.equipment_id);
  const put = usePutOnHeat(vessel.id);
  const toast = useToast();
  const wide = useWide();
  const heater = heaters.find((h) => h.equipment_id === picked) ?? heaters[0];
  if (!heater) return null;
  const busy = heater.places.length > 0;
  const oneTray = heater.places.length === 1 && heater.places[0]!.type === "vessel";
  const go = (also: boolean) =>
    put.mutate(
      { equipment_id: heater.equipment_id, also },
      {
        onSuccess: () => {
          toast.show(S.on(heater.name));
          onClose();
        },
      },
    );
  const under = (h: HeaterWarms) =>
    S.under(
      h.setpoint_c,
      h.places.map((p) => p.name),
    );
  const main = (
    <button type="button" className="button-main" disabled={put.isPending} onClick={() => go(false)}>
      {busy ? S.moveHere : S.put}
    </button>
  );
  return (
    <Sheet open title={S.put} sub={vessel.name} onClose={onClose} closeLabel={strings.actions.cancel}>
      {heaters.length === 1 ? (
        <div className="kit-card">
          <div className="kit-row">
            <span className="kit-row-main">
              <span className="kit-row-title">{heater.name}</span>
              <span className="kit-row-sub">{under(heater)}</span>
            </span>
          </div>
        </div>
      ) : (
        <div className="kit-card" role="radiogroup" aria-label={S.heaters}>
          {heaters.map((h) => (
            <label key={h.equipment_id} className="kit-row move-option">
              <input
                type="radio"
                name="heater"
                checked={h.equipment_id === heater.equipment_id}
                onChange={() => setPicked(h.equipment_id)}
              />
              <span className="kit-row-main">
                <span className="kit-row-title">{h.name}</span>
                <span className="kit-row-sub">{under(h)}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {put.error && (
        <p className="form-error" role="alert">
          {errorText(put.error)}
        </p>
      )}
      <SheetFooter>
        {wide ? (
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
        ) : (
          main
        )}
        {busy && (
          <button type="button" className="button-soft" disabled={put.isPending} onClick={() => go(true)}>
            {oneTray ? S.warmBoth : S.warmAll}
          </button>
        )}
        {wide && main}
      </SheetFooter>
    </Sheet>
  );
}
