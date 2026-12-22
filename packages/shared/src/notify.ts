import { z } from "zod";
import { type CareKind, ONE_TAP_KINDS, type TaskView } from "./care.js";
import { type AlertView, alertWords } from "./sensors.js";

/** "HH:MM", 24 h, local to the Settings timezone. */
export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "Use HH:MM" });
export const QuietHoursSchema = z
  .object({ from: HHMM, to: HHMM })
  .refine((q) => q.from !== q.to, { message: "Start and end must differ" });
export type QuietHours = z.infer<typeof QuietHoursSchema>;

/** What a destination can receive (notification categories, M5a design §3); "*" = everything, future ones too. */
export const TOPICS = ["digest", "urgent", "warnings", "node_health", "sensor_tasks"] as const;
export type Topic = (typeof TOPICS)[number];
/** The one category before M5a; an app still cached from then sends it, so it maps to what replaced it. */
const OLD_ALERT = ["urgent", "warnings", "node_health"];
export const TopicsSchema = z.preprocess(
  (v) =>
    Array.isArray(v) && v.includes("alert") ? [...new Set(v.flatMap((t) => (t === "alert" ? OLD_ALERT : [t])))] : v,
  z
    .array(z.enum([...TOPICS, "*"]))
    .min(1)
    .max(TOPICS.length + 1),
);
/** A new phone or service: everything but sensor tasks (they're in Today and the digest anyway). */
export const DEFAULT_TOPICS: Topic[] = ["digest", "urgent", "warnings", "node_health"];
/** Each category in plain words, with one line saying what it covers. */
export const TOPIC_WORDS: Record<Topic, { label: string; line: string }> = {
  digest: { label: "Digest", line: "The morning summary: what's due, open alerts." },
  urgent: {
    label: "Urgent",
    line: 'Water too hot, water low. Ignores quiet hours; repeats every 30 min until "Got it".',
  },
  warnings: {
    label: "Warnings",
    line: "Water warm or cold, air or humidity off, a backup failed. Waits for quiet hours.",
  },
  node_health: { label: "Node health", line: "Offline, battery low, a sensor gone quiet." },
  sensor_tasks: {
    label: "Sensor tasks",
    line: "pH or EC off target, a pot needs water. They're in Today and the digest anyway.",
  },
};
export type Topics = z.infer<typeof TopicsSchema>;
export const covers = (topics: readonly string[], topic: string): boolean =>
  topics.includes("*") || topics.includes(topic);

/** An Apprise link: "discord://…", "gotifys://…", "ntfy://…", "tgram://…". */
const AppriseUrl = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .regex(/^[a-z][a-z0-9+.-]*:\/\/\S+$/i, { message: "Use an Apprise link, like discord://… or ntfy://…" });
export const AppriseTargetInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  url: AppriseUrl,
  topics: TopicsSchema,
  enabled: z.boolean(),
});
export const AppriseTargetPatchSchema = AppriseTargetInputSchema.partial();
export type AppriseTargetInput = z.infer<typeof AppriseTargetInputSchema>;
export type AppriseTargetPatch = z.infer<typeof AppriseTargetPatchSchema>;

const HttpUrl = z
  .url({ protocol: /^https?$/, error: "Use an http or https address" })
  .trim()
  .max(300);
export const HeartbeatInputSchema = z.object({
  enabled: z.boolean(),
  url: HttpUrl.optional(),
  fail_url: HttpUrl.nullable().optional(),
  every_min: z.number().int().min(1).max(60).optional(),
  /** Per attempt. */
  timeout_s: z.number().int().min(1).max(60).optional(),
  /** Extra attempts after a failed ping. */
  retries: z.number().int().min(0).max(5).optional(),
  retry_delay_s: z.number().int().min(1).max(300).optional(),
});
export const HEARTBEAT_DEFAULTS = { every_min: 5, timeout_s: 10, retries: 2, retry_delay_s: 30 } as const;
export type HeartbeatInput = z.infer<typeof HeartbeatInputSchema>;

export const PushDeviceInputSchema = z.object({
  endpoint: z.url({ protocol: /^https$/, error: "Use an https address" }).max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  label: z.string().trim().max(80),
});
export type PushDeviceInput = z.infer<typeof PushDeviceInputSchema>;
export const PushDevicePatchSchema = z.object({ topics: TopicsSchema });
/** From the service worker when the browser replaced a subscription: the device keeps its name and topics. */
export const PushResubscribeSchema = PushDeviceInputSchema.pick({ endpoint: true, keys: true }).extend({
  old_endpoint: z.string().max(1000),
});
export type PushResubscribe = z.infer<typeof PushResubscribeSchema>;

export type ChannelStatus = { ok_at: string | null; error: string | null; error_at: string | null };
export type TargetView = {
  id: string;
  name: string;
  scheme: string;
  topics: Topics;
  enabled: boolean;
  status: ChannelStatus;
};
export type DeviceView = { id: string; label: string; created_at: string; topics: Topics; status: ChannelStatus };
export type HeartbeatView = {
  enabled: boolean;
  host: string | null;
  fail_set: boolean;
  every_min: number;
  timeout_s: number;
  retries: number;
  retry_delay_s: number;
  status: ChannelStatus;
};
export type NotifyView = {
  /** apprise-api is configured on the server (APPRISE_URL). */
  apprise: { available: boolean };
  targets: TargetView[];
  push: { public_key: string; devices: DeviceView[] };
  heartbeat: HeartbeatView;
  /** A working destination for urgent alerts exists (WS-ALR-05). */
  push_ready: boolean;
};

export type MessageAction = { action: "done" | "snooze"; title: string; post: string; body: unknown };
export type Message = {
  title: string;
  body: string;
  url: string;
  level: "normal" | "warning";
  tag: string;
  topic: Topic | "test";
  actions?: MessageAction[];
};

/** Care kinds in plain words (UI design §4); custom tasks use their own text. */
export const CARE_KIND_WORDS: Record<CareKind, string> = {
  top_up: "Top up",
  reservoir_change: "Nutrient change",
  reading: "Reading",
  ph_adjust: "Adjust pH",
  ec_adjust: "Adjust EC",
  flush: "Flush",
  clean: "Clean",
  calibrate: "Calibrate",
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
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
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
export const digestTimeFor = (digest: string, quiet: QuietHours | null): string =>
  inQuietHours(digest, quiet) ? quiet!.to : digest;

const MAX_LINES = 8;
const GROUP_ABOVE = 5;
/** Characters per line: 9 lines stay well under the ~4 KB a push message can carry. */
const MAX_LINE = 120;
const cut = (line: string) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1).trimEnd()}…` : line);

/** The daily digest (04 §4a): open alerts first (M5a), then overdue, then due today; null when there's nothing. */
export function digestMessage(
  tasks: TaskView[],
  o: { baseUrl: string; escalateAfter: number | null; today: string; alerts?: AlertView[] },
): Message | null {
  const alerts = [...(o.alerts ?? [])].sort(
    (a, b) =>
      Number(b.severity === "critical") - Number(a.severity === "critical") || a.opened_at.localeCompare(b.opened_at),
  );
  if (!tasks.length && !alerts.length) return null;
  const alertLines = alerts.map(
    (a) => `${a.severity === "critical" ? "Urgent · " : ""}${alertWords(a)} · ${a.scope.name}`,
  );
  const words = (t: TaskView) => (t.kind === "custom" && t.text ? t.text : CARE_KIND_WORDS[t.kind]);
  const when = (t: TaskView) => (t.late_days > 0 ? `${t.late_days} d late` : "due today");
  // Up to 5 tasks: one line each. More: one line per place, in the order of each place's first task.
  let lines: string[];
  if (!tasks.length) lines = [];
  else if (tasks.length <= GROUP_ABOVE) lines = tasks.map((t) => `${words(t)} · ${t.scope.name} · ${when(t)}`);
  else {
    const places = new Map<string, { name: string; items: string[] }>();
    for (const t of tasks) {
      const key = `${t.scope.type}:${t.scope.id}`;
      const p = places.get(key) ?? places.set(key, { name: t.scope.name, items: [] }).get(key)!;
      p.items.push(t.late_days > 0 ? `${words(t)} (${t.late_days} d late)` : words(t));
    }
    lines = [...places.values()].map((p) => `${p.name}: ${p.items.join(", ")}`);
  }
  lines = [...alertLines, ...lines];
  const extra = lines.length - MAX_LINES;
  if (extra > 0) lines = [...lines.slice(0, MAX_LINES), `+${extra} more`];
  lines = lines.map(cut);
  const late = o.escalateAfter === null ? 0 : tasks.filter((t) => t.late_days >= o.escalateAfter!).length;
  const base = o.baseUrl.replace(/\/+$/, "");
  const one = tasks.length === 1 && !alerts.length ? tasks[0]! : null;
  const n = alerts.length;
  const alertsWord = `${n} alert${n === 1 ? "" : "s"}`;
  const m: Message = {
    title: tasks.length
      ? `${tasks.length} to do today${late ? ` · ${late} late` : ""}${n ? ` · ${alertsWord}` : ""}`
      : `${alertsWord} open`,
    body: lines.join("\n"),
    url: one ? `${base}/?task=${encodeURIComponent(one.id)}` : tasks.length ? `${base}/` : `${base}/alerts`,
    level: late || alerts.some((a) => a.severity === "critical") ? "warning" : "normal",
    tag: `digest-${o.today}`,
    topic: "digest",
  };
  if (one) {
    const snooze: MessageAction = {
      action: "snooze",
      title: "Snooze 1 d",
      post: `/api/tasks/${one.id}/snooze`,
      body: { days: 1 },
    };
    m.actions = ONE_TAP_KINDS.includes(one.kind)
      ? [{ action: "done", title: "Done", post: `/api/tasks/${one.id}/done`, body: {} }, snooze]
      : [snooze];
  }
  return m;
}
