import { type AlertView, alertWords, relTime } from "@rhizel/shared";
import { strings } from "../../strings";

const T = strings.alerts;

/** "Water is 26.4 °C (limit 26)". "pH" keeps its lower-case p. */
export const alertLine = (a: AlertView) => {
  const w = alertWords(a);
  return w.startsWith("pH") ? w : w.charAt(0).toUpperCase() + w.slice(1);
};

/** Live leaks and safety-bus trips show in the danger colour; every other alert keeps the warning one (guide §8.2). */
const DANGER_KINDS: ReadonlySet<string> = new Set([
  "leak",
  "floor_leak",
  "bus_tripped",
  "safe_hold",
  "bus_disagreement",
]);
export const alertDanger = (a: Pick<AlertView, "kind" | "severity" | "closed_at">) =>
  a.severity === "critical" && a.closed_at === null && DANGER_KINDS.has(a.kind);

const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(iso));

/** "14:20" today, then the shared wording: "yesterday", "3 d ago", "24 Nov" (with the year when it isn't this one). */
export function sinceText(iso: string, now = new Date()): string {
  const r = relTime(iso, now);
  return r === "today" ? clock(iso) : r;
}

/** How long a closed alert lasted: "12 min", "3 h", "2 days". */
export function lastedText(a: AlertView): string {
  const ms = new Date(a.closed_at ?? Date.now()).getTime() - new Date(a.opened_at).getTime();
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return T.lastedMin(min);
  const h = Math.round(min / 60);
  if (h < 48) return T.lastedHours(h);
  return T.lastedDays(Math.round(h / 24));
}

export const closedDay = (a: AlertView) => day(a.closed_at ?? a.opened_at);
