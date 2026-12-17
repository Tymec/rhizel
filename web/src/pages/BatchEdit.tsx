import type { BatchView } from "@rhizel/shared";
import type { ReactNode } from "react";
import { usePackets } from "../api/packetQueries";
import { usePatchBatch } from "../api/propagationQueries";
import { useSpeciesList } from "../api/queries";
import { useToday } from "../components/care/careWords";
import { DateField } from "../components/DateField";
import { NumberField, num, SelectField, str, TextField } from "../components/fields";
import { OtherNames } from "../components/OtherNames";
import { packetCountText, packetName } from "../components/PacketParts";
import { SaveForm } from "../components/SaveForm";
import { Switch } from "../components/Switch";
import { aliasesChanged } from "../lib/aliases";
import { strings } from "../strings";

type Draft = {
  sownAt: string;
  sownCount: string;
  cultivar: string;
  seedSource: string;
  knowsFirst: boolean;
  firstSprout: string;
  packet: string;
  aliases: string[];
};

/**
 * Correct what was entered at sowing: date, count, cultivar, source, and the day the first one came up. A batch sown
 * before packets can be linked to one (takes no seeds); a batch sown from a packet has the packet as its source.
 */
export function BatchEditForm({
  b,
  onDone,
  renderLayout,
}: {
  b: BatchView;
  onDone: () => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const patch = usePatchBatch(b.id);
  const today = useToday();
  const B = strings.batch;
  // Only a batch from before packets can be linked, and only such a link can be undone.
  const canLink = !b.packet_id || b.packet_linked_later;
  const packets = usePackets({ include_used_up: true });
  const species = useSpeciesList();
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const sameSpecies = packets.data?.filter((p) => p.species_id === b.species_id) ?? [];
  return (
    <SaveForm<Draft>
      initial={{
        sownAt: b.sown_at,
        sownCount: str(b.sown_count),
        cultivar: b.cultivar ?? "",
        seedSource: b.seed_source ?? "",
        knowsFirst: b.first_sprout_on !== null,
        firstSprout: b.first_sprout_on ?? today,
        packet: b.packet_id ?? "",
        aliases: b.aliases,
      }}
      renderLayout={renderLayout}
      canSubmit={(d) => (num(d.sownCount) ?? 0) >= 1}
      onSave={(d) =>
        patch.mutateAsync({
          ...(d.sownAt !== b.sown_at && { sown_at: d.sownAt }),
          ...(num(d.sownCount) !== b.sown_count && { sown_count: num(d.sownCount) }),
          ...(d.cultivar.trim() !== (b.cultivar ?? "") && { cultivar: d.cultivar.trim() || null }),
          ...(d.seedSource.trim() !== (b.seed_source ?? "") && { seed_source: d.seedSource.trim() || null }),
          ...((d.knowsFirst ? d.firstSprout : null) !== b.first_sprout_on && {
            first_sprout_on: d.knowsFirst ? d.firstSprout : null,
          }),
          ...(canLink && (d.packet || null) !== b.packet_id && { packet_id: d.packet || null }),
          ...(aliasesChanged(b.aliases, d.aliases) && { aliases: d.aliases }),
        })
      }
      onSaved={onDone}
      render={(d, set) => (
        <>
          <div className="form-grid-2">
            <DateField label={B.sownAt} value={d.sownAt} today={today} onChange={(sownAt) => set({ ...d, sownAt })} />
            <NumberField
              label={B.sownCount}
              required
              value={d.sownCount}
              onChange={(sownCount) => set({ ...d, sownCount })}
            />
          </div>
          <TextField label={B.cultivar} value={d.cultivar} onChange={(cultivar) => set({ ...d, cultivar })} />
          {!d.packet && (
            <TextField label={B.seedSource} value={d.seedSource} onChange={(seedSource) => set({ ...d, seedSource })} />
          )}
          {canLink && (
            <SelectField
              label={B.linkPacket}
              hint={B.linkHint}
              value={d.packet}
              onChange={(packet) => set({ ...d, packet })}
            >
              <option value="">{B.noPacket}</option>
              {sameSpecies.map((p) => (
                <option key={p.id} value={p.id}>
                  {`${packetName(p, common)} · ${packetCountText(p)}`}
                </option>
              ))}
            </SelectField>
          )}
          <div className="switch-row">
            <span className="switch-row-text">
              <b>{B.knowsFirst}</b>
            </span>
            <Switch label={B.knowsFirst} on={d.knowsFirst} onChange={(knowsFirst) => set({ ...d, knowsFirst })} />
          </div>
          {d.knowsFirst && (
            <DateField
              label={B.firstSproutOn}
              value={d.firstSprout}
              today={today}
              onChange={(firstSprout) => set({ ...d, firstSprout })}
            />
          )}
          <OtherNames
            value={d.aliases}
            onChange={(aliases) => set({ ...d, aliases })}
            ownName={d.cultivar.trim() || common(b.species_id)}
          />
        </>
      )}
    />
  );
}
