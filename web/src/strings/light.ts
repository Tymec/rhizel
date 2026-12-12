import type { LightVerdict } from "@rhizel/shared";

const VERDICTS: Record<LightVerdict, string> = { low: "low", in_range: "in range", high: "high" };

export const light = {
  light: {
    title: "Light",
    verdicts: VERDICTS,
    lux: "Lux",
    dli: "DLI",
    both: "Both",
    molPerDay: (n: number) => `≈ ${n} mol/day`,
    noRange: "No range for this kind",
    /** Under the light line, in the readings sheet. */
    changedSince: (then: string, now: string) => `Read at ${then}; the lamp is at ${now} now`,
    changedSinceNoLevel: "The lights have changed since it was read",
    log: "Log light",
    logTitle: "Log light",
    probeTitle: "Log probe temperature",
    luxField: "Lux",
    probeField: "Probe temperature",
    luxBad: "Between 0 and 200,000",
    probeBad: "Between -10 and 60",
    when: "When",
    note: "Note",
    optional: "Optional",
    whole: (area: string) => `Use the whole ${area} instead`,
    thing: (name: string) => `Use ${name} only`,
    futureTime: "A reading can't be from the future",
    save: "Save",
    saved: "Saved the reading",
    readingsTitle: "Light readings",
    probeReadingsTitle: "Probe readings",
    noReadings: "No readings yet",
    readAt: (level: string) => `read at ${level}`,
    delete: "Delete",
    deleteAsk: "Delete this reading?",
    deleteConfirm: "Delete reading",
    rangeLine: (stage: string, lux: string | null, dli: string | null) =>
      `${stage} range: ${[lux, dli].filter(Boolean).join(", ")}.`,
    luxRange: (a: number, b: number) => `${a.toLocaleString("en")}–${b.toLocaleString("en")} lx`,
    dliRange: (a: number, b: number) => `${a}–${b} mol/day`,
    queuedLabel: (what: string) => `Light · ${what}`,
    fromLabel: (name: string) => `from ${name}`,
  },
} as const;
