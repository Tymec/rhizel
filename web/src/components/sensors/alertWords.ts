import { type AlertView, alertWords } from "@rhizel/shared";

/** "Water is 26.4 °C (limit 26)". */
export const alertLine = (a: AlertView) => {
  const w = alertWords(a);
  return w.charAt(0).toUpperCase() + w.slice(1);
};

const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(iso));

/** "14:20" today, "yesterday", else "24 Nov". */
export function sinceText(iso: string, now = new Date()): string {
  const day0 = (d: Date) => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.floor((day0(now) - day0(new Date(iso))) / 86_400_000);
  return days <= 0 ? clock(iso) : days === 1 ? "yesterday" : day(iso);
}

/** How long a closed alert lasted: "12 min", "3 h", "2 days". */
export function lastedText(a: AlertView): string {
  const ms = new Date(a.closed_at ?? Date.now()).getTime() - new Date(a.opened_at).getTime();
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

export const closedDay = (a: AlertView) => day(a.closed_at ?? a.opened_at);
