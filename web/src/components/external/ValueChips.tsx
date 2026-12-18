import type { ExtMetric, ExtTargetType } from "@rhizel/shared";
import { useState } from "react";
import { strings } from "../../strings";
import { ChartSheet } from "../sensors/ChartSheet";
import type { ChartSource } from "../sensors/ChartView";
import { agoText, metricText } from "./externalWords";
import { type PlacedReading, useDeviceReadings } from "./useDeviceReadings";

const V = strings.external.values;
const SHOWN: ExtMetric[] = ["lux", "air_c", "rh", "soil_moisture"];

const Antenna = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M12 12v9M8 21h8M5.6 8.4a8 8 0 0 1 12.8 0M8.5 10.5a4 4 0 0 1 7 0" strokeLinecap="round" />
    <circle cx="12" cy="10" r="1" />
  </svg>
);

/**
 * What a place's devices say now: up to three chips (light, temperature, humidity) with an antenna glyph. A device
 * gone quiet shows muted and dashed with its age. A chip opens the chart.
 */
export function ValueChips({
  type,
  id,
  name,
  className,
}: {
  type: ExtTargetType;
  id: string;
  name: string;
  className?: string;
}) {
  const list = useDeviceReadings(type, id);
  const [open, setOpen] = useState<ChartSource | null>(null);
  const chips = SHOWN.flatMap((m) => {
    const hit = list.find((p) => p.reading.metric === m && p.reading.last_value !== null);
    return hit ? [{ m, hit }] : [];
  }).slice(0, 3);
  if (chips.length === 0) return null;
  const sourceOf = (m: ExtMetric): ChartSource => ({
    env: { type, id },
    env_metric: m,
    label: strings.external.metrics[m],
    unit: m === "lux" ? "lx" : m === "air_c" ? "°C" : "%",
  });
  return (
    <>
      <span className={className ? `ext-chips ${className}` : "ext-chips"}>
        {chips.map(({ m, hit }) => (
          <Chip key={m} metric={m} hit={hit} onOpen={() => setOpen(sourceOf(m))} />
        ))}
      </span>
      <ChartSheet source={open} sub={name} onClose={() => setOpen(null)} />
    </>
  );
}

function Chip({ metric, hit, onOpen }: { metric: ExtMetric; hit: PlacedReading; onOpen: () => void }) {
  const { reading, stale } = hit;
  const text = metricText(metric, reading.last_value as number);
  const age = stale && reading.last_at ? agoText(reading.last_at) : null;
  return (
    <button
      type="button"
      className={stale ? "ext-chip ext-chip-stale" : "ext-chip"}
      aria-label={V.chipLabel(strings.external.metrics[metric], text, age)}
      title={V.antenna}
      onClick={onOpen}
    >
      <Antenna />
      {text}
      {age ? ` · ${age}` : ""}
    </button>
  );
}
