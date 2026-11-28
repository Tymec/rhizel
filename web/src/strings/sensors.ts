import type { SeriesRange, TargetMetric } from "@rhizel/shared";

const one = (v: number) => String(Math.round(v * 100) / 100);

/** Charts, targets and alerts (M5a). */
export const sensors = {
  chart: {
    metric: {
      ph: "pH",
      ec: "EC",
      water_c: "Water temperature",
      air_c: "Air temperature",
      humidity_pct: "Humidity",
    } satisfies Record<TargetMetric, string>,
    unit: { ph: "", ec: "mS/cm", water_c: "°C", air_c: "°C", humidity_pct: "%" } satisfies Record<TargetMetric, string>,
    ranges: { "24h": "24 h", "7d": "7 d", "30d": "30 d", "1y": "1 y" } satisfies Record<SeriesRange, string>,
    rangeLabel: "Range",
    lowest: "Lowest",
    average: "Average",
    highest: "Highest",
    empty: "No values in this range yet.",
    plantsLike: (lo: number, hi: number, unit: string) =>
      `Your plants like ${one(lo)}–${one(hi)}${unit ? ` ${unit}` : ""}`,
    limits: "Alert limits",
    logged: "You logged",
    care: "Care",
    offline: "Node offline",
    open: (what: string) => `${what} chart`,
    close: "Close chart",
    summary: (what: string, range: string, lo: number, hi: number, unit: string) =>
      `${what} over ${range}, ${one(lo)} to ${one(hi)}${unit ? ` ${unit}` : ""}`,
    at: (when: string, value: string) => `${when} · ${value}`,
  },
  alerts: {
    title: "Alerts",
    nav: "Alerts",
    needsLook: (n: number) => `Needs a look · ${n}`,
    gotIt: "Got it",
    seen: "Seen",
    urgent: "Urgent",
    open: (n: number) => `Open · ${n}`,
    recent: "Last 30 days",
    filter: "System",
    allSystems: "All systems",
    none: "Nothing needs a look.",
    noneRecent: "No alerts in the last 30 days.",
    since: (when: string) => `since ${when}`,
    lasted: (day: string, how: string) => `${day} · ${how}`,
    badge: (n: number) => `Alerts, ${n} to look at`,
    bell: (n: number) => (n ? `Alerts, ${n} to look at` : "Alerts"),
    allNodes: "All nodes",
  },
} as const;
