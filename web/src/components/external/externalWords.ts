import { EXT_METRIC_INFO, type ExtDeviceView, type ExtMetric, relTime } from "@rhizel/shared";
import { strings } from "../../strings";

const X = strings.external;

/** "8 s ago", "2 min ago", "3 h ago", then days and dates. */
export function agoText(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return X.page.ago.now;
  if (s < 60) return X.page.ago.sec(s);
  const m = Math.round(s / 60);
  if (m < 60) return X.page.ago.min(m);
  const h = Math.floor(m / 60);
  if (h < 24) return X.page.ago.hour(h);
  const d = Math.floor(h / 24);
  return d < 7 ? X.page.ago.day(d) : relTime(iso, new Date(now));
}

/** How long it has been quiet: "40 min", "3 h", "2 d". */
export function quietText(iso: string, now = Date.now()): string {
  const m = Math.max(1, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 60) return X.page.quiet.min(m);
  const h = Math.floor(m / 60);
  return h < 24 ? X.page.quiet.hour(h) : X.page.quiet.day(Math.floor(h / 24));
}

/** The right-hand status of a device row. */
export function statusText(d: ExtDeviceView, now = Date.now()): string {
  if (d.status === "off") return X.page.status.off;
  if (d.status === "never" || !d.last_at) return X.page.status.never;
  return d.status === "stale" ? X.page.status.stale(quietText(d.last_at, now)) : agoText(d.last_at, now);
}

/** "Light, temperature, humidity · Windowsill". */
export function deviceSub(d: ExtDeviceView): string {
  if (d.readings.length === 0) return X.page.noReadings;
  const kinds = [...new Set(d.readings.map((r) => X.metricShort[r.metric]))].map((k, i) =>
    i === 0 ? k : k.toLowerCase(),
  );
  const places = [...new Set(d.readings.map((r) => r.target_name).filter((n): n is string => Boolean(n)))];
  return `${kinds.join(", ")} · ${places.length ? places.join(", ") : X.page.notPlaced}`;
}

const nf = (v: number, max = 1) => v.toLocaleString("en-US", { maximumFractionDigits: max });

/** "1,204 lx", "22.1 °C", "48 %", "41 W", "On". */
export function metricText(metric: ExtMetric, v: number): string {
  if (metric === "on") return v >= 0.5 ? X.onOff.on : X.onOff.off;
  const unit = EXT_METRIC_INFO[metric].unit;
  const n = metric === "lux" || metric === "watts" ? nf(Math.round(v), 0) : nf(v, 1);
  return `${n} ${unit}`;
}
