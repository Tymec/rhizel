import { usePatchLocation } from "../../api/queries";
import { TextField } from "../../components/fields";
import { SaveForm } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { strings } from "../../strings";

type Props = { open: boolean; onClose: () => void; locationId: string; name: string };

/** Rename a room. Nothing else about a room can be edited. */
export function EditRoomSheet({ open, onClose, locationId, name }: Props) {
  return open ? <EditRoomForm onClose={onClose} locationId={locationId} name={name} /> : null;
}

function EditRoomForm({ onClose, locationId, name }: Omit<Props, "open">) {
  const patch = usePatchLocation(locationId);
  return (
    <SaveForm
      initial={{ name }}
      canSubmit={(v) => v.name.trim() !== ""}
      // An unchanged name is no request: the sheet just closes.
      onSave={(v) => (v.name.trim() === name ? Promise.resolve(null) : patch.mutateAsync({ name: v.name.trim() }))}
      onSaved={onClose}
      renderLayout={(body, footer) => (
        <Sheet
          open
          title={strings.roomPage.editRoom}
          sub={name}
          closeLabel={strings.actions.cancel}
          onClose={onClose}
          footer={footer}
        >
          {body}
        </Sheet>
      )}
      render={(v, set) => (
        <TextField
          label={strings.places.roomName}
          required
          focusFirst
          value={v.name}
          onChange={(n) => set({ name: n })}
        />
      )}
    />
  );
}
