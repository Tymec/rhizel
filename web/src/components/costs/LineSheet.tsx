import { SPLIT_MODES, type SplitMode } from "@rhizel/shared";
import { useState } from "react";
import { useEquipment, useProducts } from "../../api/gearQueries";
import { usePackets } from "../../api/packetQueries";
import { usePlants, useSpeciesList } from "../../api/queries";
import { formatMoney } from "../../money";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { NumberField, SelectField, TextField } from "../fields";
import { ProductPicker } from "../gear/ProductPicker";
import { Icon } from "../icons";
import { Segmented } from "../kit";
import { packetName } from "../PacketParts";
import { Sheet } from "../Sheet";
import { type DraftLine, LINE_KINDS, type LineKind, lineState, ratioText, typedFor } from "./purchaseDraft";
import { TargetPicker, useTargetOptions } from "./TargetPicker";

const P = strings.costs.purchases;

/** What, Amount, "It's", then what that kind needs. Shared by the phone's line sheet and the wide dialog's side box. */
export function LineEditor({
  line,
  onChange,
  currency,
  focusWhat = false,
}: {
  line: DraftLine;
  onChange: (l: DraftLine) => void;
  currency: string;
  /** A new, blank line: its What box takes the focus. */
  focusWhat?: boolean;
}) {
  const setKind = (kind: LineKind) => {
    if (kind === line.kind) return;
    // A link belongs to its kind; the targets stay in case the grower comes back to them.
    onChange({ ...line, kind, link: null, quantity: "1" });
  };
  return (
    <>
      <div className="purchase-two">
        <TextField
          label={P.what}
          required
          value={line.what}
          focusFirst={focusWhat}
          onChange={(what) => onChange({ ...line, what })}
        />
        <TextField
          label={P.amount}
          required
          inputMode="decimal"
          value={line.amount}
          onChange={(amount) => onChange({ ...line, amount })}
        />
      </div>
      <div className="field">
        <span className="field-label">{P.its}</span>
        <div className="gear-chips" role="group" aria-label={P.its}>
          {LINE_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className="chip-button"
              aria-pressed={k === line.kind}
              onClick={() => setKind(k)}
            >
              {P.for[k]}
            </button>
          ))}
        </div>
      </div>
      {line.kind === "targets" && <SplitEditor line={line} onChange={onChange} currency={currency} />}
      {line.kind === "shelf" && <ShelfEditor line={line} onChange={onChange} />}
      {(line.kind === "packet" || line.kind === "equipment" || line.kind === "plant") && (
        <LinkEditor kind={line.kind} line={line} onChange={onChange} />
      )}
    </>
  );
}

/** Split segmented, one row per target with its live share, the add button and the hint (or the error). */
function SplitEditor({
  line,
  onChange,
  currency,
}: {
  line: DraftLine;
  onChange: (l: DraftLine) => void;
  currency: string;
}) {
  const wide = useWide();
  const options = useTargetOptions();
  const [picking, setPicking] = useState(false);
  const state = lineState(line);
  const roomOf = (type: string, id: string) => options.find((o) => o.type === type && o.id === id)?.room ?? "";
  const setMode = (mode: SplitMode) =>
    onChange({ ...line, mode, targets: line.targets.map((t) => ({ ...t, typed: typedFor(mode) })) });
  const labels = wide ? P.splitsShort : P.splits;
  const total = formatMoney(state.amountMinor ?? 0, currency);
  return (
    <>
      <div className="field">
        <span className="field-label">{P.split}</span>
        <Segmented
          label={P.split}
          value={line.mode}
          onChange={setMode}
          options={SPLIT_MODES.map((m) => ({ value: m, label: labels[m] }))}
        />
      </div>
      {line.targets.length > 0 && (
        <div className="share-rows">
          {line.targets.map((t, i) => {
            // Its room (board PhoneSplit: "Living room"); a room says nothing more.
            const sub = t.type === "room" ? "" : t.room || roomOf(t.type, t.id);
            return (
              <div key={`${t.type}:${t.id}`} className="share-row">
                <span className="share-name">
                  <b>{t.name}</b>
                  {sub && !wide && <span className="muted small">{sub}</span>}
                </span>
                {line.mode === "even" ? (
                  <span />
                ) : (
                  <input
                    className="share-in"
                    inputMode="decimal"
                    aria-label={P.share(t.name)}
                    value={t.typed}
                    onChange={(e) =>
                      onChange({
                        ...line,
                        targets: line.targets.map((x, j) => (j === i ? { ...x, typed: e.target.value } : x)),
                      })
                    }
                  />
                )}
                <b className="share-amt" data-testid="share-amount">
                  {state.shares ? formatMoney(state.shares[i] ?? 0, currency) : ""}
                </b>
                <button
                  type="button"
                  className="icon-button share-x"
                  aria-label={P.removeTarget(t.name)}
                  onClick={() => onChange({ ...line, targets: line.targets.filter((_, j) => j !== i) })}
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button type="button" className="link-button purchase-add" onClick={() => setPicking(true)}>
        {P.addTarget}
      </button>
      {line.targets.length > 0 &&
        (state.splitError ? (
          <p className="form-error small" role="alert" data-testid="split-hint">
            {state.splitError}
          </p>
        ) : (
          <p className="muted small" data-testid="split-hint">
            {P.splitHint(ratioText(line, state.shares), total)}
          </p>
        ))}
      <TargetPicker
        open={picking}
        options={options}
        exclude={line.targets.map((t) => `${t.type}:${t.id}`)}
        onClose={() => setPicking(false)}
        onPick={(o) =>
          onChange({
            ...line,
            targets: [
              ...line.targets,
              { type: o.type, id: o.id, name: o.name, room: o.room, typed: typedFor(line.mode) },
            ],
          })
        }
      />
    </>
  );
}

/** For the shelf: which product (the gear picker) and how many containers. */
function ShelfEditor({ line, onChange }: { line: DraftLine; onChange: (l: DraftLine) => void }) {
  const products = useProducts();
  return (
    <>
      {line.link ? (
        <div className="purchase-picked">
          <b>{line.link.name}</b>
          <button type="button" className="link-button" onClick={() => onChange({ ...line, link: null })}>
            {P.change}
          </button>
        </div>
      ) : (
        <ProductPicker
          products={products.data ?? []}
          roles={[]}
          onPick={(p) => onChange({ ...line, link: { id: p.id, name: p.name, unit: p.unit, role: p.product_role } })}
        />
      )}
      <NumberField label={P.howMany} value={line.quantity} onChange={(quantity) => onChange({ ...line, quantity })} />
    </>
  );
}

function useLinkOptions(kind: "packet" | "equipment" | "plant"): { id: string; name: string }[] {
  const packets = usePackets({ include_used_up: true });
  const species = useSpeciesList();
  const equipment = useEquipment();
  const plants = usePlants();
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;
  if (kind === "packet") return (packets.data ?? []).map((p) => ({ id: p.id, name: packetName(p, common) }));
  if (kind === "equipment") return (equipment.data ?? []).map((e) => ({ id: e.id, name: e.name }));
  return (plants.data ?? []).filter((p) => p.status === "alive").map((p) => ({ id: p.id, name: p.name }));
}

/** A seed packet, a thing of equipment or a plant: the one it bought. */
function LinkEditor({
  kind,
  line,
  onChange,
}: {
  kind: "packet" | "equipment" | "plant";
  line: DraftLine;
  onChange: (l: DraftLine) => void;
}) {
  const options = useLinkOptions(kind);
  // What it links now stays on the list (a used-up packet, an ended plant).
  if (line.link && !options.some((o) => o.id === line.link!.id)) options.unshift(line.link);
  return (
    <SelectField
      label={P.pick[kind]}
      value={line.link?.id ?? ""}
      onChange={(id) => {
        const o = options.find((x) => x.id === id);
        onChange({ ...line, link: o ? { id: o.id, name: o.name } : null });
      }}
    >
      <option value="">{P.choose}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </SelectField>
  );
}

/** Phone: one line in its own sheet. Done keeps it (only once it can be saved), Remove line drops it. */
export function LineSheet({
  line: initial,
  currency,
  onDone,
  onRemove,
  onClose,
}: {
  line: DraftLine;
  currency: string;
  onDone: (l: DraftLine) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [line, setLine] = useState(initial);
  const problem = lineState(line).problem;
  return (
    <Sheet
      open
      title={P.line}
      onClose={onClose}
      footer={
        <div className="purchase-line-acts">
          <button type="button" className="button-soft purchase-remove" onClick={onRemove}>
            {P.removeLine}
          </button>
          <button type="button" className="button-main" disabled={problem !== null} onClick={() => onDone(line)}>
            {P.done}
          </button>
        </div>
      }
    >
      <LineEditor line={line} onChange={setLine} currency={currency} />
    </Sheet>
  );
}
