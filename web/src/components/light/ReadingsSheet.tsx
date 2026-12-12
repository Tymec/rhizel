import type { EnvMetric, EnvReadingView } from "@rhizel/shared";
import { useState } from "react";
import { useDeleteEnvReading, useEnvReadings, useQueuedReadings } from "../../api/envQueries";
import { useEquipment } from "../../api/gearQueries";
import { luxText, readingAgo } from "../../lightLine";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { levelWord } from "../gear/gearState";
import { Card, Row } from "../kit";
import { PendingMark } from "../PendingMark";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import type { LightThing } from "./LogLightSheet";

const T = strings.light;

const valueText = (r: { metric: EnvMetric; value: number }) =>
  r.metric === "lux" ? luxText(r.value) : `${r.value} °C`;

/** "Read at 20 %; the lamp is at 30 % now", for the first lamp that has changed since the reading. */
function changedHint(r: EnvReadingView, now: Map<string, { level: number | null; level_max: number | null }>) {
  for (const l of r.lights) {
    const cur = now.get(l.equipment_id);
    if (l.level !== null && cur && cur.level !== null && cur.level !== l.level)
      return T.changedSince(levelWord(l.level, l.level_max), levelWord(cur.level, cur.level_max));
  }
  return null;
}

/**
 * The last five readings of one thing: value, when, and (for lux) how the lamps were set. Delete asks once, in place,
 * and needs a connection. Readings still waiting to sync show first.
 */
export function ReadingsSheet({
  open,
  onClose,
  thing,
  metric = "lux",
  onLog,
}: {
  open: boolean;
  onClose: () => void;
  thing: LightThing;
  metric?: EnvMetric;
  onLog: () => void;
}) {
  const readable = thing.type !== "batch";
  const list = useEnvReadings(
    { target_type: thing.type === "batch" ? "vessel" : thing.type, target_id: thing.id, metric, limit: 5 },
    open && readable,
  );
  const waiting = useQueuedReadings(thing, metric);
  const gear = useEquipment({ include_retired: true }, open && metric === "lux");
  const lamps = new Map((gear.data ?? []).map((e) => [e.id, { level: e.level, level_max: e.level_max }]));
  const del = useDeleteEnvReading();
  const online = useOnline();
  const [asking, setAsking] = useState<string | null>(null);
  const rows = list.data ?? [];
  return (
    <Sheet
      open={open}
      title={metric === "lux" ? T.readingsTitle : T.probeReadingsTitle}
      sub={thing.name}
      onClose={onClose}
      footer={
        <button type="button" className="button-main" onClick={onLog}>
          {metric === "lux" ? T.log : T.probeTitle}
        </button>
      }
    >
      <Card>
        {rows.length === 0 && waiting.length === 0 && <p className="muted gear-pad">{T.noReadings}</p>}
        {waiting.map((w) => (
          <Row key={w.id} title={w.label} side={<PendingMark />} />
        ))}
        {rows.map((r) => (
          <div key={r.id}>
            <Row
              title={valueText(r)}
              sub={[readingAgo(r.time), metric === "lux" ? changedHint(r, lamps) : null, r.note]
                .filter(Boolean)
                .join(" · ")}
              side={
                <button type="button" className="link-button" onClick={() => setAsking(asking === r.id ? null : r.id)}>
                  {T.delete}
                </button>
              }
            />
            {asking === r.id && (
              <div className="stack-tight gear-pad">
                <p>{T.deleteAsk}</p>
                <button
                  type="button"
                  className="button-danger"
                  disabled={!online || del.isPending}
                  onClick={() => del.mutate(r.id, { onSuccess: () => setAsking(null) })}
                >
                  {T.deleteConfirm}
                </button>
                {del.error && (
                  <p className="form-error" role="alert">
                    {errorText(del.error)}
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </Card>
    </Sheet>
  );
}
