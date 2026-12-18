import { type LightDisplay, type LightView, relTime } from "@rhizel/shared";
import { shortDay } from "./components/care/careWords";
import { strings } from "./strings";

const T = strings.light;

/** "23k lx", "800 lx". */
export function luxText(lux: number): string {
  if (lux < 1000) return `${Math.round(lux)} lx`;
  const k = Math.round(lux / 100) / 10;
  return `${k}k lx`;
}

export type LightLine = {
  text: string;
  tone: "ok" | "muted" | "warn";
  /** DLI was asked for but no lamp lets it be worked out: the lux shows instead. */
  fallbackToLux: boolean;
};

const part = (value: string, verdict: LightView["verdict"]) => (verdict ? `${value} · ${T.verdicts[verdict]}` : value);

/**
 * One line of light for a plant, by the Light setting: lux, DLI or both, each with its verdict against the stage's
 * range (none when the stage has no range). A reading over 30 days old shows its date and no verdict. Display only.
 */
export function lightLine(light: LightView, display: LightDisplay): LightLine {
  const lux = luxText(light.lux);
  const from = deviceSource(light);
  if (light.stale && from)
    return { text: `${lux} · ${from} · ${readingAgo(light.time)}`, tone: "muted", fallbackToLux: false };
  if (light.stale) return { text: `${lux} · ${shortDay(light.time)}`, tone: "muted", fallbackToLux: false };
  const luxPart = part(lux, light.verdict);
  const dliPart = light.dli === null ? null : part(T.molPerDay(light.dli), light.dli_verdict);
  const noDli = display !== "lux" && dliPart === null;
  const parts = display === "lux" || noDli ? [luxPart] : display === "dli" ? [dliPart!] : [luxPart, dliPart!];
  const shown =
    display === "lux" || noDli
      ? [light.verdict]
      : display === "dli"
        ? [light.dli_verdict]
        : [light.verdict, light.dli_verdict];
  const verdicts = shown.filter((v) => v !== null);
  const tone = verdicts.length === 0 ? "muted" : verdicts.every((v) => v === "in_range") ? "ok" : "warn";
  return { text: (from ? [...parts, from] : parts).join(" · "), tone, fallbackToLux: display !== "lux" && noDli };
}

/** "from Windowsill sensor" when the lux came from an external device. */
export function deviceSource(v: { source?: "hand" | "device"; device_name?: string | null }): string | null {
  return v.source === "device" && v.device_name ? strings.external.values.fromDevice(v.device_name) : null;
}

/** When a reading was taken: "just now", "12 min ago", "2 h ago", then "yesterday", "3 d ago" and dates. */
export function readingAgo(iso: string, now = new Date()): string {
  const mins = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  if (mins < 2) return T.justNow;
  if (mins < 60) return T.minAgo(mins);
  if (mins < 24 * 60) return T.hourAgo(Math.floor(mins / 60));
  return relTime(iso, now);
}
