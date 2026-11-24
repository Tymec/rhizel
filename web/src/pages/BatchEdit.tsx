import type { BatchView } from "@rhizel/shared";
import { usePatchBatch } from "../api/propagationQueries";
import { useToday } from "../components/care/careWords";
import { DateField } from "../components/DateField";
import { NumberField, num, str, TextField } from "../components/fields";
import { SaveForm } from "../components/SaveForm";
import { Switch } from "../components/Switch";
import { strings } from "../strings";

type Draft = {
  sownAt: string;
  sownCount: string;
  cultivar: string;
  seedSource: string;
  knowsFirst: boolean;
  firstSprout: string;
};

/** Correct what was entered at sowing: date, count, cultivar, source, and the day the first one came up. */
export function BatchEditForm({ b, onDone }: { b: BatchView; onDone: () => void }) {
  const patch = usePatchBatch(b.id);
  const today = useToday();
  const B = strings.batch;
  return (
    <SaveForm<Draft>
      initial={{
        sownAt: b.sown_at,
        sownCount: str(b.sown_count),
        cultivar: b.cultivar ?? "",
        seedSource: b.seed_source ?? "",
        knowsFirst: b.first_sprout_on !== null,
        firstSprout: b.first_sprout_on ?? today,
      }}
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
        })
      }
      onSaved={onDone}
      render={(d, set) => (
        <>
          <DateField label={B.sownAt} value={d.sownAt} today={today} onChange={(sownAt) => set({ ...d, sownAt })} />
          <NumberField label={B.sownCount} value={d.sownCount} onChange={(sownCount) => set({ ...d, sownCount })} />
          <TextField label={B.cultivar} value={d.cultivar} onChange={(cultivar) => set({ ...d, cultivar })} />
          <TextField label={B.seedSource} value={d.seedSource} onChange={(seedSource) => set({ ...d, seedSource })} />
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
        </>
      )}
    />
  );
}
