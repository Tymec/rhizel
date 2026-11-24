import { type ChannelStatus, localClock, type Topics } from "@hydrocore/shared";
import { strings } from "../../strings";

const T = strings.notify;
export type Tone = "ok" | "bad" | "off";

/** "Everything", "Digest", "Alerts" or "Digest, Alerts". */
export const receivesText = (topics: Topics) =>
  topics.includes("*") ? T.everything : topics.map((t) => T.topicWords[t] ?? t).join(", ");

/** Multi-select with Everything on its own: picking it clears the rest, picking another clears it; never empty. */
export function toggleTopic(topics: Topics, t: Topics[number]): Topics {
  if (t === "*") return ["*"];
  const rest = topics.filter((x) => x !== "*");
  const next = rest.includes(t) ? rest.filter((x) => x !== t) : [...rest, t];
  return next.length ? (["digest", "alert"] as const).filter((x) => next.includes(x)) : topics;
}

/** "21 Nov" in the home timezone. */
export const dayText = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: tz }).format(new Date(iso));

/** "3 min ago" within the hour, else "today, 08:00", "yesterday, 08:00" or "21 Nov, 08:00" in the home timezone. */
export function whenText(iso: string, tz: string, now = new Date()): string {
  const at = new Date(iso);
  const mins = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (mins >= 0 && mins < 60) return mins <= 1 ? "just now" : `${mins} min ago`;
  const a = localClock(at, tz);
  const today = localClock(now, tz).date;
  const yesterday = localClock(new Date(now.getTime() - 86_400_000), tz).date;
  const day = a.date === today ? "today" : a.date === yesterday ? "yesterday" : dayText(iso, tz);
  return `${day}, ${a.time}`;
}

/** The newer of the last good send and the last error decides the dot. */
export function lastResult(
  status: ChannelStatus,
  enabled: boolean,
  tz: string,
): { tone: Tone; line: string; detail: string | null } {
  if (!enabled) return { tone: "off", line: T.off, detail: null };
  const failed = !!status.error_at && (!status.ok_at || status.error_at > status.ok_at);
  if (failed)
    return {
      tone: "bad",
      line: T.lastFailed,
      detail: T.failed(status.error ?? T.lastFailed, whenText(status.error_at!, tz)),
    };
  if (status.ok_at) return { tone: "ok", line: T.sent(whenText(status.ok_at, tz)), detail: null };
  return { tone: "off", line: T.nothingYet, detail: null };
}
