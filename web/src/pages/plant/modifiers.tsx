import type { PlantView } from "@rhizel/shared";
import { Link } from "react-router";
import { usePatchPlant, useRecovery } from "../../api/plantQueries";
import { useBatch } from "../../api/propagationQueries";
import { usePlants } from "../../api/queries";
import { shortDay } from "../../components/care/careWords";
import { SelectField } from "../../components/fields";
import { Badge } from "../../components/kit";
import { errorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { Switch } from "../../components/Switch";
import { strings } from "../../strings";

const S = strings.settling;

/** Settling in (opens its sheet), Resting, Display: calm pills for the plant page header. */
export function ModifierChips({ p, onSettling }: { p: PlantView; onSettling: () => void }) {
  return (
    <>
      {p.recovery && (
        <button type="button" className="chip-pill chip-soft chip-pill-btn" onClick={onSettling}>
          {S.chip(p.recovery.day, p.recovery.days)}
        </button>
      )}
      {p.modifiers.includes("resting") && <span className="chip-pill chip-soft">{S.resting}</span>}
      {p.modifiers.includes("display") && <span className="chip-pill">{S.display}</span>}
    </>
  );
}

/** The same, small, for plant rows in lists. */
export function ModifierBadges({ p }: { p: PlantView }) {
  if (p.status !== "alive") return null;
  return (
    <>
      {p.recovery && <Badge tone="ok">{S.short(p.recovery.day, p.recovery.days)}</Badge>}
      {p.modifiers.includes("resting") && <Badge tone="ok">{S.resting}</Badge>}
      {p.modifiers.includes("display") && <Badge tone="plain">{S.display}</Badge>}
    </>
  );
}

/** "From Parent A · bought 17 Nov, divided 18 Nov" or "From seed batch: Tomato, sown 8 Dec"; on a parent, how many came from it. */
export function Lineage({ p }: { p: PlantView }) {
  const L = strings.lineage;
  const parent = p.parent;
  const batch = useBatch(p.origin_batch_id ?? "").data;
  if (!parent && !batch && p.children === 0) return null;
  return (
    <div className="lineage muted">
      {parent && (
        <Link to={`/plants/${parent.id}`} className="lineage-link">
          {L.from} <span className="lineage-name">{parent.name}</span>
          {" · "}
          {[
            L.bought(shortDay(parent.acquired_at)),
            parent.ended_at &&
              (parent.status === "divided"
                ? L.divided(shortDay(parent.ended_at))
                : L.ended(
                    strings.plants.endStatus[parent.status as keyof typeof strings.plants.endStatus] ?? parent.status,
                    shortDay(parent.ended_at),
                  )),
          ]
            .filter(Boolean)
            .join(", ")}
        </Link>
      )}
      {batch && (
        <Link to={`/batches/${batch.id}`} className="lineage-link">
          {L.fromBatch} <span className="lineage-name">{batch.cultivar ?? p.species.common}</span>
          {`, ${L.sown(shortDay(batch.sown_at))}`}
        </Link>
      )}
      {p.children > 0 && <span>{p.status === "divided" ? L.dividedInto(p.children) : L.cameFrom(p.children)}</span>}
    </div>
  );
}

/** Tap on the settling pill: how far along, what it changes, +7 days / End now. */
export function SettlingSheet({ p, open, onClose }: { p: PlantView; open: boolean; onClose: () => void }) {
  const recovery = useRecovery(p.id);
  const r = p.recovery;
  const endDay = r ? shortDay(r.ends_at) : "";
  const pct = r ? Math.min(100, Math.round((r.day / r.days) * 100)) : 0;
  return (
    <Sheet open={open && !!r} title={S.title} sub={p.name} onClose={onClose}>
      {r && (
        <div className="stack settling">
          <div className="stack-tight">
            <div className="settling-row">
              <b>{S.dayOf(r.day, r.days)}</b>
              <span className="muted">{S.ends(endDay)}</span>
            </div>
            <div
              className="settling-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={r.days}
              aria-valuenow={r.day}
              aria-label={S.dayOf(r.day, r.days)}
            >
              <span style={{ width: `${pct}%` }} />
            </div>
            <small className="muted">{S.started(shortDay(r.started_at), S.reasons[r.reason] ?? r.reason)}</small>
          </div>
          <p>{S.intro}</p>
          <ul className="settling-list">
            <li>
              <b>{S.noFeedTitle}</b> {S.noFeed(endDay)}
            </li>
            <li>
              <b>{S.waterTitle}</b> {S.waterBody}
            </li>
            <li>{S.normal}</li>
          </ul>
          {recovery.error && <p className="form-error">{errorText(recovery.error)}</p>}
          <div className="settling-actions">
            <button
              type="button"
              className="button-soft"
              disabled={recovery.isPending}
              onClick={() => recovery.mutate({ action: "extend", days: 7 })}
            >
              {S.extend}
            </button>
            <button
              type="button"
              className="button-outline"
              disabled={recovery.isPending}
              onClick={() => recovery.mutate({ action: "end" }, { onSuccess: onClose })}
            >
              {S.endNow}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** In the plant's More sheet: start settling in, switch between growing and display. */
export function MoreModifiers({ p, onDone }: { p: PlantView; onDone: () => void }) {
  const recovery = useRecovery(p.id);
  const patch = usePatchPlant(p.id);
  const display = p.tracking === "display";
  const error = recovery.error ?? patch.error;
  return (
    <>
      <div className="kit-row">
        <span className="kit-row-main">
          <span className="kit-row-title">{S.trackGrowth}</span>
          <span className="kit-row-sub">{S.trackHint}</span>
        </span>
        <Switch
          label={S.trackGrowth}
          on={!display}
          disabled={patch.isPending}
          onChange={(on) => patch.mutate({ tracking: on ? "full" : "display" })}
        />
      </div>
      {!display && !p.recovery && (
        <div className="kit-row">
          <span className="kit-row-main">
            <span className="kit-row-title">{S.startTitle}</span>
            <span className="kit-row-sub">{S.startHint}</span>
          </span>
          <button
            type="button"
            className="button-soft"
            disabled={recovery.isPending}
            onClick={() => recovery.mutate({ action: "start" }, { onSuccess: onDone })}
          >
            {S.startButton}
          </button>
        </div>
      )}
      {error && <p className="form-error">{errorText(error)}</p>}
    </>
  );
}

/** "From plant": any plant, living or ended (a divided parent no longer lives). */
export function ParentPicker({
  value,
  onChange,
  exclude,
}: {
  value: string;
  onChange: (id: string) => void;
  exclude?: string;
}) {
  const plants = usePlants({ status: "all" });
  const L = strings.lineage;
  const list = (plants.data ?? []).filter((x) => x.id !== exclude);
  return (
    <SelectField label={L.fromPlant} value={value} onChange={onChange}>
      <option value="">{L.none}</option>
      {list.map((x) => (
        <option key={x.id} value={x.id}>
          {x.status === "alive"
            ? `${x.name} · ${x.species.common}`
            : `${x.name} · ${strings.plants.endStatus[x.status as keyof typeof strings.plants.endStatus] ?? x.status}`}
        </option>
      ))}
    </SelectField>
  );
}

/** Settling in on add: on by default for a division; the length comes from the species. */
export function SettleSwitch({
  origin,
  days,
  on,
  onChange,
}: {
  origin: "division" | "cutting";
  days: number;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const L = strings.lineage;
  const label = origin === "division" ? L.settleSplit : L.settleCutting;
  return (
    <div className="switch-row">
      <span className="switch-row-text">
        <b>{label}</b>
        <small className="muted">{L.settleHint(days)}</small>
      </span>
      <Switch label={label} on={on} onChange={onChange} />
    </div>
  );
}
