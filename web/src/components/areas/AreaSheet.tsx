import { AREA_KINDS, type AreaKind, type AreaPatch, type AreaView } from "@rhizel/shared";
import { useId, useState } from "react";
import { useCreateArea, useDeleteArea, usePatchArea } from "../../api/areaQueries";
import { useEquipment } from "../../api/gearQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { aliasesChanged } from "../../lib/aliases";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { OtherNames } from "../OtherNames";
import { errorText, SaveForm } from "../SaveForm";
import { Sheet } from "../Sheet";
import { AreaKindIcon } from "./AreaKindIcon";

type Props = {
  open: boolean;
  onClose: () => void;
  locationId: string;
  roomName: string;
  /** Given: the sheet edits this area. Not given: it adds one. */
  area?: AreaView;
  onSaved?: (area: AreaView) => void;
};

type Values = { name: string; kind: AreaKind; aliases: string[] };

const S = strings.areas;

/** Add an area to a room, or rename it, change its kind and delete it. */
export function AreaSheet({ open, ...rest }: Props) {
  return open ? <AreaForm {...rest} /> : null;
}

function AreaForm({ onClose, locationId, roomName, area, onSaved }: Omit<Props, "open">) {
  const create = useCreateArea();
  const patch = usePatchArea(area?.id ?? "");
  const kindName = useId();
  return (
    <SaveForm<Values>
      initial={{ name: area?.name ?? "", kind: area?.kind ?? "shelf", aliases: area?.aliases ?? [] }}
      canSubmit={(v) => v.name.trim() !== ""}
      submitLabel={area ? strings.actions.save : S.add}
      onSave={async (v) => {
        const name = v.name.trim();
        if (!area) return create.mutateAsync({ location_id: locationId, name, kind: v.kind });
        const changes: AreaPatch = {};
        if (name !== area.name) changes.name = name;
        if (v.kind !== area.kind) changes.kind = v.kind;
        if (aliasesChanged(area.aliases, v.aliases)) changes.aliases = v.aliases;
        // Nothing changed: no request, the sheet just closes.
        return Object.keys(changes).length ? patch.mutateAsync(changes) : null;
      }}
      onSaved={(saved) => {
        if (saved) onSaved?.(saved as AreaView);
        onClose();
      }}
      renderLayout={(body, footer) => (
        <Sheet
          open
          title={area ? S.editTitle : S.addTitle}
          sub={roomName}
          onClose={onClose}
          closeLabel={strings.actions.cancel}
          footer={footer}
        >
          {body}
        </Sheet>
      )}
      render={(v, set) => (
        <>
          <TextField
            label={S.name}
            required
            focusFirst
            maxLength={60}
            placeholder={S.namePlaceholder}
            value={v.name}
            onChange={(name) => set({ ...v, name })}
          />
          <fieldset className="area-kind">
            <legend>{S.kind}</legend>
            <div className="area-kind-tiles">
              {AREA_KINDS.map((k) => (
                <label key={k} className="area-kind-tile">
                  <input
                    type="radio"
                    name={kindName}
                    value={k}
                    checked={v.kind === k}
                    onChange={() => set({ ...v, kind: k })}
                  />
                  <AreaKindIcon kind={k} size={22} />
                  <span>{S.kinds[k]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {area && <OtherNames value={v.aliases} onChange={(aliases) => set({ ...v, aliases })} ownName={v.name} />}
          {area && <DeleteArea area={area} locationId={locationId} roomName={roomName} onDeleted={onClose} />}
        </>
      )}
    />
  );
}

/** Delete turns into an ask in place: the area goes, what stood there stays in the room. */
function DeleteArea({
  area,
  locationId,
  roomName,
  onDeleted,
}: {
  area: AreaView;
  locationId: string;
  roomName: string;
  onDeleted: () => void;
}) {
  const del = useSingleFlight(useDeleteArea(area.id));
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  // The room's cached list: a light set on this area keeps lighting what stood there as picks of those things.
  const gear = useEquipment({ location_id: locationId, include_retired: true });
  const lights = (gear.data ?? []).some(
    (e) => e.status === "active" && e.serves.some((s) => s.type === "area" && s.id === area.id),
  );
  if (!asking)
    return (
      <div className="area-delete-wrap">
        <button type="button" className="button-danger" onClick={() => setAsking(true)}>
          {S.delete}
        </button>
      </div>
    );
  return (
    <div className="card stack-tight area-delete-ask">
      <p>
        <b>{S.deleteAsk(area.name)}</b>
      </p>
      <p className="muted">{S.deleteBody(area.systems + area.vessels, roomName, lights, area.reading_count)}</p>
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
      <div className="area-delete-buttons">
        <button type="button" className="button-soft" onClick={() => setAsking(false)}>
          {strings.actions.cancel}
        </button>
        <button
          type="button"
          className="button-danger"
          disabled={!online || del.isPending}
          onClick={() => del.mutate(undefined, { onSuccess: onDeleted })}
        >
          {S.deleteConfirm}
        </button>
      </div>
      {!online && <p className="muted small">{strings.offline.needsConnection}</p>}
    </div>
  );
}
