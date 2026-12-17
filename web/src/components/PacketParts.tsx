import type { PacketCountKind, PacketView, WishView } from "@rhizel/shared";
import type { ReactNode } from "react";
import { useCreatePacket, usePatchPacket } from "../api/packetQueries";
import { useSpeciesIcons, useSpeciesList } from "../api/queries";
import { aliasesChanged } from "../lib/aliases";
import { strings } from "../strings";
import { useToday } from "./care/careWords";
import { PriceBox, priceOk, useEditPrice, useSaveNewPrice } from "./costs/PriceField";
import { DateField } from "./DateField";
import { NumberField, num, SelectField, str, TextArea, TextField } from "./fields";
import { Icon } from "./icons";
import { Badge, Row } from "./kit";
import { OtherNames } from "./OtherNames";
import { PlantIcon } from "./PlantIcon";
import { SaveForm } from "./SaveForm";
import { Sheet } from "./Sheet";
import { wishSpeciesId } from "./WishParts";
import { WishSpeciesHint } from "./WishSheet";

const S = strings.packets;

/** "5 left", "about 320 · 45 used", "45 used", "Not sown from yet", "Used up". */
export function packetCountText(p: PacketView): string {
  if (p.used_up && p.count_kind === "exact" && p.count === 0) return S.usedUp;
  if (p.count_kind === "exact") return S.left(p.count ?? 0);
  if (p.count_kind === "approx") return p.used ? `${S.about(p.count ?? 0)} · ${S.used(p.used)}` : S.about(p.count ?? 0);
  return p.used ? S.used(p.used) : S.notSown;
}

/** The packet's cultivar, or its species' common name. */
export const packetName = (p: { cultivar: string | null; species_id: string }, common: (id: string) => string) =>
  p.cultivar ?? common(p.species_id);

export function HintBadge({ hint }: { hint: PacketView["hint"] }) {
  if (hint === "sow_soon") return <Badge tone="ok">{S.sowSoon}</Badge>;
  if (hint === "old") return <Badge tone="warn">{S.old}</Badge>;
  return null;
}

export function PacketRow({ p, common }: { p: PacketView; common: (id: string) => string }) {
  const iconOf = useSpeciesIcons();
  const name = packetName(p, common);
  const sub = [
    p.cultivar ? common(p.species_id) : null,
    p.packed_on ? S.packed(p.packed_on) : p.bought_on ? S.bought(p.bought_on) : p.source,
    p.germination_rate !== null ? S.rate(p.germination_rate) : null,
  ].filter(Boolean);
  return (
    <Row
      to={`/packets/${p.id}`}
      lead={<PlantIcon icon={iconOf(p.species_id)} photoUrl={p.photo_thumb} label={name} />}
      title={name}
      sub={sub.join(" · ")}
      badges={p.hint ? <HintBadge hint={p.hint} /> : undefined}
      side={<span className="tabular">{packetCountText(p)}</span>}
      chevron
    />
  );
}

/** Active date field with a quiet left-aligned Remove button underneath. */
function ActiveOptionalDate({
  label,
  value,
  today,
  onChange,
}: {
  label: string;
  value: string;
  today: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="packet-date-active">
      <DateField label={label} value={value} today={today} onChange={onChange} />
      <button type="button" className="packet-date-remove" onClick={() => onChange("")}>
        {`${S.fields.remove}: ${label.toLowerCase()}`}
      </button>
    </div>
  );
}

type Values = {
  species: string;
  cultivar: string;
  source: string;
  packed: string;
  bought: string;
  kind: PacketCountKind;
  count: string;
  notes: string;
  /** A new packet's price, put after it is saved (an existing one's is useEditPrice's). */
  price: string;
  /** Other names; only an existing packet's are edited here. */
  aliases: string[];
};

/**
 * Add or edit a packet. `compact` (adding one while sowing) asks only what sowing needs; dates, notes and a photo
 * can be added on the packet later. The species can't change once something was sown from the packet.
 * `wish` (Add as seed packet on a wish) fills in what the wish knows; saving moves the wish to Got.
 */
export function PacketForm({
  packet,
  speciesId,
  compact = false,
  wish,
  onDone,
  renderLayout,
}: {
  packet?: PacketView;
  speciesId?: string;
  wish?: WishView;
  compact?: boolean;
  onDone: (p: PacketView) => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const create = useCreatePacket();
  const patch = usePatchPacket(packet?.id ?? "");
  const savePrice = useSaveNewPrice();
  const editPrice = useEditPrice({ type: "packet", id: packet?.id ?? "" });
  const species = useSpeciesList();
  const today = useToday();
  const initial: Values = {
    // A wish's written name counts when it names a species added since.
    species: packet?.species_id ?? speciesId ?? (wish && wishSpeciesId(wish, species.data)) ?? "",
    cultivar: packet?.cultivar ?? wish?.cultivar ?? "",
    source: packet?.source ?? wish?.source ?? "",
    packed: packet?.packed_on ?? "",
    bought: packet?.bought_on ?? "",
    kind: packet?.count_kind ?? (compact ? "unknown" : "exact"),
    count: str(packet?.count),
    notes: packet?.notes ?? wish?.notes ?? "",
    price: "",
    aliases: packet?.aliases ?? [],
  };
  // No species is picked for the grower: a wrong one can't be changed once something is sown from the packet.
  const speciesOf = (d: Values) => d.species;
  const countOk = (d: Values) => d.kind === "unknown" || (num(d.count) !== undefined && Number.isInteger(num(d.count)));
  return (
    <SaveForm
      initial={initial}
      submitLabel={compact ? S.saveCompact : S.save}
      renderLayout={renderLayout}
      canSubmit={(d) => speciesOf(d) !== "" && countOk(d) && (packet ? editPrice.ok : priceOk(d.price))}
      onSave={async (d) => {
        const body = {
          species_id: speciesOf(d),
          count_kind: d.kind,
          ...(d.kind === "unknown" ? {} : { count: num(d.count)! }),
        };
        if (!packet) {
          const made = await create.mutateAsync({
            ...body,
            ...(d.cultivar.trim() ? { cultivar: d.cultivar.trim() } : {}),
            ...(d.source.trim() ? { source: d.source.trim() } : {}),
            ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
            ...(d.packed ? { packed_on: d.packed } : {}),
            ...(d.bought ? { bought_on: d.bought } : {}),
            ...(wish ? { wish_id: wish.id } : {}),
          });
          await savePrice({ type: "packet", id: made.id }, d.price, d.bought || null);
          return made;
        }
        const saved = await patch.mutateAsync({
          ...body,
          ...(d.kind === "unknown" ? { count: null } : {}),
          ...(body.species_id === packet.species_id ? { species_id: undefined } : {}),
          cultivar: d.cultivar.trim() || null,
          source: d.source.trim() || null,
          notes: d.notes.trim() || null,
          packed_on: d.packed || null,
          bought_on: d.bought || null,
          ...(aliasesChanged(initial.aliases, d.aliases) ? { aliases: d.aliases } : {}),
        });
        await editPrice.save();
        return saved;
      }}
      onSaved={(p) => onDone(p as PacketView)}
      render={(d, set) => (
        <>
          <div className="form-grid-2">
            <SelectField
              label={S.fields.species}
              required
              value={speciesOf(d)}
              onChange={(sp) => set({ ...d, species: sp })}
              disabled={!!packet && packet.batches > 0}
            >
              {!d.species && (
                <option value="" disabled>
                  {S.fields.chooseSpecies}
                </option>
              )}
              {species.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.names.common}
                </option>
              ))}
            </SelectField>
            <TextField label={S.fields.cultivar} value={d.cultivar} onChange={(cultivar) => set({ ...d, cultivar })} />
          </div>
          {wish && !d.species && (
            <WishSpeciesHint wish={wish} back={`/propagation?tab=wishlist&wish=${wish.id}&got=1`} />
          )}
          <TextField label={S.fields.source} value={d.source} onChange={(source) => set({ ...d, source })} />
          {!compact && (
            <>
              {(d.packed || d.bought) && (
                <div className={d.packed && d.bought ? "form-grid-2" : undefined}>
                  {d.packed && (
                    <ActiveOptionalDate
                      label={S.fields.packed}
                      value={d.packed}
                      today={today}
                      onChange={(packed) => set({ ...d, packed })}
                    />
                  )}
                  {d.bought && (
                    <ActiveOptionalDate
                      label={S.fields.bought}
                      value={d.bought}
                      today={today}
                      onChange={(bought) => set({ ...d, bought })}
                    />
                  )}
                </div>
              )}
              {(!d.packed || !d.bought) && (
                <div className="packet-dates-add">
                  {!d.packed && (
                    <button type="button" className="packet-date-btn" onClick={() => set({ ...d, packed: today })}>
                      <Icon name="plus" size={15} />
                      {S.fields.addPacked}
                    </button>
                  )}
                  {!d.bought && (
                    <button type="button" className="packet-date-btn" onClick={() => set({ ...d, bought: today })}>
                      <Icon name="plus" size={15} />
                      {S.fields.addBought}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          <fieldset className="field segmented-field">
            <legend className="field-label">{S.fields.howMany}</legend>
            <div className="segmented">
              {(["exact", "approx", "unknown"] as const).map((k) => (
                <label key={k} className="segmented-option">
                  <input
                    type="radio"
                    className="visually-hidden"
                    name="count-kind"
                    checked={d.kind === k}
                    onChange={() => set({ ...d, kind: k })}
                  />
                  <span>{S.kinds[k]}</span>
                </label>
              ))}
            </div>
            <small className="muted field-hint">{S.kindHint}</small>
          </fieldset>
          {d.kind !== "unknown" && (
            <NumberField
              label={d.kind === "exact" ? S.fields.countExact : S.fields.countApprox}
              required
              value={d.count}
              onChange={(count) => set({ ...d, count })}
            />
          )}
          {!compact &&
            (packet ? (
              <PriceBox value={editPrice.text} onChange={editPrice.setText} disabled={!editPrice.ready} />
            ) : (
              <PriceBox value={d.price} onChange={(price) => set({ ...d, price })} />
            ))}
          {!compact && <TextArea label={S.fields.notes} value={d.notes} onChange={(notes) => set({ ...d, notes })} />}
          {packet && !compact && (
            <OtherNames
              value={d.aliases}
              onChange={(aliases) => set({ ...d, aliases })}
              ownName={d.cultivar.trim() || species.data?.find((s) => s.id === d.species)?.names.common || ""}
            />
          )}
          {wish && <small className="muted wish-saving">{strings.wishes.savingMoves}</small>}
        </>
      )}
    />
  );
}

/** Add or edit seed packet dialog with a pinned full-bleed footer (UI design §12.2). */
export function PacketSheet({
  open,
  packet,
  title,
  sub,
  onClose,
}: {
  open: boolean;
  packet?: PacketView;
  title: string;
  sub?: string;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <PacketForm
      packet={packet}
      onDone={onClose}
      renderLayout={(body, footer) => (
        <Sheet open title={title} sub={sub} onClose={onClose} footer={footer}>
          {body}
        </Sheet>
      )}
    />
  );
}
