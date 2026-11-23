import { z } from "zod";
import { type CareKind, ONE_TAP_KINDS, type TaskView } from "./care.js";

/** "HH:MM", 24 h, local to the Settings timezone. */
export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Use HH:MM" });
export const QuietHoursSchema = z.object({ from: HHMM, to: HHMM }).refine((q) => q.from !== q.to, { message: "Start and end must differ" });
export type QuietHours = z.infer<typeof QuietHoursSchema>;

export const CHANNELS = ["gotify", "discord", "healthchecks"] as const;
export type Channel = (typeof CHANNELS)[number];

const httpUrl = (protocols: string[]) =>
  z
    .string()
    .trim()
    .max(300)
    .refine((u) => URL.canParse(u) && protocols.includes(new URL(u).protocol), { message: `Use a ${protocols.map((p) => p.replace(":", "")).join(" or ")} address` });

export const GotifyInputSchema = z.object({ enabled: z.boolean(), url: httpUrl(["http:", "https:"]), token: z.string().trim().min(1).max(200).optional() });
export const DiscordInputSchema = z.object({ enabled: z.boolean(), webhook_url: httpUrl(["https:"]).optional() });
export const HealthchecksInputSchema = z.object({ enabled: z.boolean(), ping_url: httpUrl(["http:", "https:"]).optional() });
export type GotifyInput = z.infer<typeof GotifyInputSchema>;
export type DiscordInput = z.infer<typeof DiscordInputSchema>;
export type HealthchecksInput = z.infer<typeof HealthchecksInputSchema>;

export const PushDeviceInputSchema = z.object({
  endpoint: z
    .string()
    .max(1000)
    .refine((u) => URL.canParse(u) && new URL(u).protocol === "https:", { message: "Use an https address" }),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  label: z.string().trim().max(80),
});
export type PushDeviceInput = z.infer<typeof PushDeviceInputSchema>;

export type ChannelStatus = { ok_at: string | null; error: string | null; error_at: string | null };
export type NotifyView = {
  gotify: { enabled: boolean; host: string | null; token_set: boolean; status: ChannelStatus };
  discord: { enabled: boolean; webhook_set: boolean; status: ChannelStatus };
  healthchecks: { enabled: boolean; host: string | null; status: ChannelStatus };
  push: { public_key: string; devices: { id: string; label: string; created_at: string; status: ChannelStatus }[] };
  /** Gotify enabled with a good send, or any device with one (WS-ALR-05, used from M5). */
  push_ready: boolean;
};

export type MessageAction = { action: "done" | "snooze"; title: string; post: string; body: unknown };
export type Message = { title: string; body: string; url: string; level: "normal" | "warning"; tag: string; actions?: MessageAction[] };

/** Care kinds in plain words (UI design §4); custom tasks use their own text. */
export const CARE_KIND_WORDS: Record<CareKind, string> = {
  top_up: "Top up",
  reservoir_change: "Nutrient change",
  reading: "Reading",
  ph_adjust: "Adjust pH",
  ec_adjust: "Adjust EC",
  flush: "Flush",
  clean: "Clean",
  calibrate: "Calibrate probes",
  check: "Check",
  check_trays: "Check the trays are dry",
  water: "Water",
  fertilize: "Feed",
  rotate: "Turn pot",
  repot: "Repot",
  prune: "Prune",
  wipe_leaves: "Wipe leaves",
  mist: "Mist",
  change_water: "Change water",
  treat: "Treat",
  custom: "Custom",
};

/** Local calendar date and wall-clock time in a timezone. */
export function localClock(now: Date, tz: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** From inclusive, to exclusive; a range with from > to wraps midnight. */
export function inQuietHours(time: string, quiet: QuietHours | null): boolean {
  if (!quiet) return false;
  return quiet.from < quiet.to ? time >= quiet.from && time < quiet.to : time >= quiet.from || time < quiet.to;
}

/** A digest time inside quiet hours goes out when they end, the same day. */
export const digestTimeFor = (digest: string, quiet: QuietHours | null): string => (inQuietHours(digest, quiet) ? quiet!.to : digest);

const MAX_LINES = 8;

/** The daily digest (04 §4a): overdue first, then due today; null when nothing is due. */
export function digestMessage(tasks: TaskView[], o: { baseUrl: string; escalateAfter: number | null; today: string }): Message | null {
  if (!tasks.length) return null;
  const words = (t: TaskView) => (t.kind === "custom" && t.text ? t.text : CARE_KIND_WORDS[t.kind]);
  const when = (t: TaskView) => (t.late_days > 0 ? `${t.late_days} d late` : "due today");
  const lines = tasks.slice(0, MAX_LINES).map((t) => `${words(t)} · ${t.scope.name} · ${when(t)}`);
  if (tasks.length > MAX_LINES) lines.push(`+${tasks.length - MAX_LINES} more`);
  const late = o.escalateAfter === null ? 0 : tasks.filter((t) => t.late_days >= o.escalateAfter!).length;
  const base = o.baseUrl.replace(/\/+$/, "");
  const one = tasks.length === 1 ? tasks[0]! : null;
  const m: Message = {
    title: `${tasks.length} to do today${late ? ` · ${late} late` : ""}`,
    body: lines.join("\n"),
    url: one ? `${base}/?task=${encodeURIComponent(one.id)}` : `${base}/`,
    level: late ? "warning" : "normal",
    tag: `digest-${o.today}`,
  };
  if (one) {
    const snooze: MessageAction = { action: "snooze", title: "Snooze 1 d", post: `/api/tasks/${one.id}/snooze`, body: { days: 1 } };
    m.actions = ONE_TAP_KINDS.includes(one.kind) ? [{ action: "done", title: "Done", post: `/api/tasks/${one.id}/done`, body: {} }, snooze] : [snooze];
  }
  return m;
}
