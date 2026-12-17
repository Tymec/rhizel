import type { LocationInput } from "@rhizel/shared";
import { usePatchLocation } from "../../api/queries";
import { TextField } from "../../components/fields";
import { OtherNames } from "../../components/OtherNames";
import { SaveForm } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { aliasesChanged } from "../../lib/aliases";
import { strings } from "../../strings";

type Props = { open: boolean; onClose: () => void; locationId: string; name: string; aliases?: string[] };

/** Rename a room and give it other names. Nothing else about a room can be edited. */
export function EditRoomSheet({ open, onClose, locationId, name, aliases }: Props) {
  return open ? <EditRoomForm onClose={onClose} locationId={locationId} name={name} aliases={aliases} /> : null;
}

function EditRoomForm({ onClose, locationId, name, aliases }: Omit<Props, "open">) {
  const patch = usePatchLocation(locationId);
  return (
    <SaveForm
      initial={{ name, aliases: aliases ?? [] }}
      canSubmit={(v) => v.name.trim() !== ""}
      // Nothing changed: no request, the sheet just closes.
      onSave={(v) => {
        const changes: Partial<LocationInput> = {};
        if (v.name.trim() !== name) changes.name = v.name.trim();
        if (aliasesChanged(aliases, v.aliases)) changes.aliases = v.aliases;
        return Object.keys(changes).length ? patch.mutateAsync(changes) : Promise.resolve(null);
      }}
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
        <>
          <TextField
            label={strings.places.roomName}
            required
            focusFirst
            value={v.name}
            onChange={(n) => set({ ...v, name: n })}
          />
          <OtherNames value={v.aliases} onChange={(a) => set({ ...v, aliases: a })} ownName={v.name} />
        </>
      )}
    />
  );
}
