import { type BatchView, ROLES_FOR, type VesselView } from "@rhizel/shared";
import { useState } from "react";
import { usePackets } from "../api/packetQueries";
import { useCreateBatch } from "../api/propagationQueries";
import { useSpeciesIcons, useSpeciesList } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { useDaysSince, useToday } from "./care/careWords";
import { DateField } from "./DateField";
import { NumberField, num, SelectField } from "./fields";
import { UsageSection, type UseRow } from "./gear/UsageSection";
import { Badge, Row } from "./kit";
import { HintBadge, PacketForm, packetCountText, packetName } from "./PacketParts";
import { PlantIcon } from "./PlantIcon";
import { errorText } from "./SaveForm";
import { useToast } from "./Toast";

export function BatchRow({ b, common }: { b: BatchView; common: string }) {
  const daysSince = useDaysSince();
  const iconOf = useSpeciesIcons();
  const alive = b.counts.at(-1)?.alive ?? 0;
  return (
    <Row
      to={`/batches/${b.id}`}
      lead={<PlantIcon icon={iconOf(b.species_id)} label={common} />}
      title={[common, b.cultivar].filter(Boolean).join(" · ")}
      sub={strings.propagation.batchRow(alive, b.sown_count, daysSince(b.sown_at))}
      side={
        b.germination_rate !== null ? <Badge tone="ok">{strings.propagation.percent(b.germination_rate)}</Badge> : null
      }
    />
  );
}

/**
 * Sow a batch from a seed packet (design: seed stash): pick the packet (or add one on the way), then how many and
 * when. Species and cultivar come from the packet; an exact packet caps the count at what's left.
 */
export function BatchForm({
  vessels,
  vesselId,
  packetId,
  onDone,
}: {
  vessels: VesselView[];
  vesselId?: string;
  packetId?: string;
  onDone: () => void;
}) {
  const create = useSingleFlight(useCreateBatch());
  const packets = usePackets();
  const species = useSpeciesList();
  const toast = useToast();
  const online = useOnline();
  const [vessel, setVessel] = useState(vesselId ?? vessels[0]?.id ?? "");
  const [chosen, setChosen] = useState(packetId ?? "");
  const [adding, setAdding] = useState(false);
  const [count, setCount] = useState("10");
  const [countTouched, setCountTouched] = useState(false);
  const [uses, setUses] = useState<UseRow[]>([]);
  const today = useToday();
  // null until picked, so it follows Settings' today when Settings finishes loading.
  const [sownAt, setSownAt] = useState<string | null>(null);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  const inUse = packets.data?.filter((p) => !p.used_up) ?? [];
  const packet = packets.data?.find((p) => p.id === chosen);
  const max = packet?.count_kind === "exact" ? (packet.count ?? 0) : undefined;
  // An untouched count starts at what an exact packet has left, not more.
  const shown = !countTouched && max !== undefined && (num(count) ?? 0) > max ? String(max) : count;
  const n = num(shown);
  const tooMany = max !== undefined && n !== undefined && n > max;
  return (
    <>
      {!vesselId && (
        <SelectField label={strings.propagation.vessel} value={vessel} onChange={setVessel}>
          {vessels.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </SelectField>
      )}
      {packetId ? (
        <p className="muted small">
          {strings.batch.fromPacketShort}: <b>{packet ? packetName(packet, common) : ""}</b>
        </p>
      ) : (
        <fieldset className="fieldset packet-pick">
          <legend>{strings.batch.fromPacket}</legend>
          {inUse.map((p) => (
            <label key={p.id} className="packet-pick-option">
              <input
                type="radio"
                name="packet"
                checked={!adding && chosen === p.id}
                onChange={() => {
                  setAdding(false);
                  setChosen(p.id);
                }}
              />
              <span className="packet-pick-text">
                <b>{packetName(p, common)}</b>
                <span className="muted small">
                  {[p.cultivar ? common(p.species_id) : null, packetCountText(p)].filter(Boolean).join(" · ")}
                </span>
              </span>
              <HintBadge hint={p.hint === "sow_soon" ? p.hint : null} />
            </label>
          ))}
          <label className="packet-pick-option">
            <input type="radio" name="packet" checked={adding} onChange={() => setAdding(true)} />
            <span className="packet-pick-text">
              <b>{strings.batch.newPacket}</b>
            </span>
          </label>
        </fieldset>
      )}
      {adding ? (
        <PacketForm
          compact
          onDone={(p) => {
            setAdding(false);
            setChosen(p.id);
          }}
        />
      ) : (
        <>
          <NumberField
            label={strings.batch.sownCount}
            value={shown}
            onChange={(v) => {
              setCountTouched(true);
              setCount(v);
            }}
            hint={max !== undefined ? strings.batch.upTo(max) : undefined}
          />
          <DateField label={strings.batch.sownAt} value={sownAt ?? today} today={today} onChange={setSownAt} />
          <UsageSection roles={ROLES_FOR.medium} value={uses} onChange={setUses} />
          {chosen && (
            <p className="muted small">
              {max !== undefined && n !== undefined && !tooMany
                ? strings.batch.fromPacketNote(max - n)
                : strings.batch.fromPacketLine}
            </p>
          )}
          {!chosen && <p className="muted small">{strings.batch.morePackets}</p>}
          {create.error && (
            <p className="form-error" role="alert">
              {errorText(create.error)}
            </p>
          )}
          <button
            type="button"
            className="button-main"
            disabled={!online || !vessel || !chosen || !n || n < 1 || tooMany || create.isPending}
            onClick={() =>
              create.mutate(
                {
                  vessel_id: vessel,
                  packet_id: chosen,
                  sown_count: n!,
                  sown_at: sownAt ?? today,
                  ...(uses.length ? { uses } : {}),
                },
                {
                  onSuccess: () => {
                    onDone();
                    toast.show(strings.batch.sowN(n!));
                  },
                },
              )
            }
          >
            {strings.batch.sowN(n && n > 0 ? n : 0)}
          </button>
        </>
      )}
    </>
  );
}
