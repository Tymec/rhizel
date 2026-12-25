import type { ActivityAction, ActivityEntry, CareKind } from "@rhizel/shared";
import { entityWords, measuredText, todayIn } from "@rhizel/shared";
import { areaHref } from "../areas";
import { strings } from "../strings";
import { kindLabel } from "./care/careWords";
import { scopeWords } from "./safety/eventWords";

type D = Record<string, unknown>;
/** Ending away mode sets its last day to before the day of the change; setting it never does. */
const awayEnded = ([, to]: [unknown, unknown], time: string) => {
  const until = (to as { until?: string } | null)?.until;
  return !!until && until < todayIn(undefined, new Date(time));
};

const T = strings.activity;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v));
const SA = strings.safety.activity;
const safetyScope = (scope: unknown) => (scope ? scopeWords(String(scope)) : strings.safety.eventTray);
/** The care kind in words. A reminder of the grower's own whose text wasn't kept reads "Reminder", never "Custom". */
const kind = (d: D) =>
  d.kind === "custom" && !d.text ? T.reminder : kindLabel(d.kind as CareKind, (d.text as string | null) ?? null);
/** A simulator's own line names sensors by id ("safety dry leak_tray_2"): say them in words. */
const simWords = (what: string) => what.replace(/\b[a-z]+[a-z0-9]*(?:_[a-z0-9]+)+\b/g, (id) => entityWords(id));
const metricName: Record<string, string> = {
  ph: "pH",
  ec: "EC",
  water_c: "Water °C",
  air_c: "Air °C",
  humidity_pct: "Humidity",
};
const metric = (d: D) => metricName[String(d.metric)] ?? String(d.metric ?? "");
/** The alert's words as the server stored them ("water is 26.4 °C (limit 26)"). */
const alertText = (d: D) => String(d.text ?? d.kind ?? "");
const readings = (d: D) =>
  ["ph", "ec", "water_c"]
    .filter((m) => d[m] !== undefined && d[m] !== null)
    .map((m) => `${metricName[m]} ${measuredText(m, num(d[m]))}`)
    .join(", ");
/** 900 → "15 min", 10800 → "3 h". */
const wake = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);
const press = (d: D) => {
  const kinds = Array.isArray(d.kinds) ? (d.kinds as string[]) : [];
  const words = kinds.map((k) => T.press.done[k] ?? k);
  // "fed and watered": the first word capitalised by the line, the rest as they are.
  return words.join(" and ");
};
const stage = (s: unknown) => strings.stages[String(s)] ?? String(s);

/** What happened, without the target: "Logged Top up", "Moved → DWC tote A". */
const WHAT: Record<ActivityAction, (d: D, time: string) => string> = {
  "location.create": () => "Added room",
  "location.update": () => "Changed room",
  "location.delete": () => "Deleted room",
  "rack.create": () => "Added rack",
  "rack.update": () => "Changed rack",
  "rack.delete": () => "Deleted rack",
  "area.create": () => "Added area",
  "area.update": () => "Changed area",
  "area.delete": () => "Deleted area",
  "area.move": (d) => {
    const n = num(d.count);
    const things = `${n} thing${n === 1 ? "" : "s"}`;
    return d.out ? `Took ${things} out of areas` : `Moved ${things} to area`;
  },
  "system.create": () => "Added system",
  "system.update": () => "Changed system",
  "system.layout": () => "Changed spots",
  "system.leak_test": () => "Leak test passed",
  "system.retire": () => "Retired system",
  "species.create": () => "Added plant kind",
  "species.update": () => "Edited plant kind",
  "species.sync": (d) => `Built-in plant kinds updated (${num(d.added) + num(d.updated)})`,
  "vessel.create": () => "Added vessel",
  "vessel.update": () => "Changed vessel",
  "batch.create": (d) => `Sowed ${d.sown_count ?? ""}`.trim(),
  "batch.update": () => "Changed batch",
  "batch.count": (d) => `Counted ${d.sprouted} sprouted`,
  "batch.graduate": (d) => T.movedOn(num(d.plants)),
  "packet.create": () => "Added seed packet",
  "packet.update": () => "Changed seed packet",
  "packet.use_up": () => "Marked used up",
  "packet.restore": () => "Back in use",
  "packet.delete": () => "Deleted seed packet",
  "plant.create": () => "Added plant",
  "plant.update": () => "Changed plant",
  "plant.move": (d) => `Moved → ${(d.to as { label?: string } | null)?.label ?? T.notPlaced}`,
  "plant.stage": (d) =>
    `Now ${stage((d.changes as D | undefined)?.stage ? ((d.changes as D).stage as unknown[])[1] : "")}`,
  "plant.end": (d) =>
    `Ended (${String(((d.changes as D | undefined)?.status as unknown[] | undefined)?.[1] ?? "").replace("_", " ")})`,
  "plant.bring_back": (d) => (d.undo ? "Ending undone" : "Brought back"),
  "plant.recovery_start": () => "Settling in",
  "plant.recovery_update": () => "Settling in changed",
  "plant.recovery_end": (d) => (d.removed ? "Settling in removed" : "Settled in"),
  "harvest.add": (d) => `Harvest${d.count ? ` · ${d.count}` : ""}${d.weight_g ? ` · ${d.weight_g} g` : ""}`,
  "harvest.update": () => "Changed harvest",
  "harvest.delete": () => "Deleted harvest",
  "health_issue.add": (d) => `Health issue: ${d.name}`,
  "health_issue.update": (d) => `Changed health issue: ${d.name}`,
  "health_issue.resolve": (d) => `Resolved ${d.name}`,
  "treatment.add": (d) => `Treatment: ${d.what}`,
  "treatment.delete": () => "Deleted treatment",
  "health_score.add": (d) => `Health ${d.score}/5`,
  "health_score.update": () => "Changed health score",
  "health_score.delete": () => "Deleted health score",
  "journal.add": () => "Note",
  "journal.update": () => "Edited note",
  "journal.delete": () => "Deleted note",
  "journal.restore": () => "Restored note",
  "journal.purge": (d) => `Cleared ${d.count} deleted notes`,
  "photo.add": () => "Photo",
  "photo.update": () => "Changed caption",
  "photo.delete": () => "Deleted photo",
  "care.log": (d) => `Logged ${kind(d)}`,
  "care.delete": (d) => `Deleted ${kind(d)}`,
  "reading.add": (d) => `Reading ${readings(d)}`,
  "reading.delete": (d) => `Deleted reading ${readings(d)}`,
  "rule.create": (d) => `New reminder: ${kind(d)}`,
  "rule.update": (d) => `Changed reminder: ${kind(d)}`,
  "rule.delete": (d) => `Deleted reminder: ${kind(d)}`,
  "task.done": (d) => `Done: ${kind(d)}`,
  "task.snooze": (d) => `Snoozed ${kind(d)} for ${d.days} d`,
  "task.skip": (d) => `Skipped ${kind(d)}`,
  "task.open": (d) => `Opened task ${kind(d)}`,
  "task.update": (d) => `Updated task ${kind(d)}`,
  "task.close": (d) => `Closed task ${kind(d)}`,
  "task.reopen": (d) => `Reopened task ${kind(d)}`,
  "target.set": (d) => `Set ${metric(d)} target`,
  "target.reset": (d) => `${metric(d)} target back to the plants' range`,
  "alert.open": (d) => `Alert: ${alertText(d)}`,
  "alert.raise": (d) => `Urgent now: ${alertText(d)}`,
  "alert.lower": (d) => `No longer urgent: ${alertText(d)}`,
  "alert.close": (d) => `All clear: ${alertText(d)}`,
  "alert.ack": (d) => `Seen: ${alertText(d)}`,
  "batch.ungraduate": (d) => T.putBack(String((d.plant as { name?: string } | undefined)?.name ?? "")),
  "change.undo": (d) => {
    const undoes = (d.undoes as { action?: string } | undefined)?.action ?? "";
    const place = (d.to as { label?: string } | null | undefined)?.label;
    return T.undone(undoes, { place, stage: d.stage ? stage(d.stage) : undefined });
  },
  "settings.update": (d, time) => {
    // Extras are logged as flat keys: "extras.costs": [false, true].
    const c = (d.changes ?? {}) as Record<string, [unknown, unknown]>;
    if (c.away && Object.keys(c).length === 1)
      return awayEnded(c.away, time) ? strings.away.activityOff : strings.away.activityOn;
    const keys = Object.keys(c).filter((k) => k.startsWith("extras."));
    const only = keys.length === 1 && Object.keys(c).length === 1 ? keys[0] : null;
    const name = only ? strings.extras.rows[only.slice(7) as keyof typeof strings.extras.rows]?.title : undefined;
    return only && name ? `${name} ${c[only]?.[1] ? "enabled" : "disabled"}` : "Changed settings";
  },
  "notify_target.create": () => "Added notification service",
  "notify_target.update": () => "Changed notification service",
  "notify_target.delete": () => "Removed notification service",
  "heartbeat.update": () => "Changed heartbeat",
  "push_device.create": () => "Added device",
  "push_device.update": () => "Changed device",
  "push_device.delete": () => "Removed device",
  "key.create": () => "Made assistant key",
  "key.revoke": () => "Revoked assistant key",
  "password.change": () => "Changed the password",
  "password.recover": () => "Set a new password with a recovery code",
  "backup.create": () => "Made a backup",
  "backup.restore": () => "Restored a backup",
  "node.add": () => "Added node",
  "node.update": (d) => (d.report_s ? `Set node to wake every ${wake(num(d.report_s))}` : "Changed node"),
  "node.attach": () => "Attached node",
  "node.detach": () => "Detached node",
  "node.remove": () => "Removed node",
  "node.password": () => "Made a new node password",
  "sim.create": () => "Added simulated node",
  "sim.remove": () => "Removed simulated node",
  "sim.inject": (d) => `Simulated: ${simWords(String(d.what ?? "a change"))}`,
  "guide.create": () => "Wrote a guide",
  "guide.update": () => "Changed a guide",
  "guide.delete": () => "Deleted a guide",
  "wish.create": () => "Added wish",
  "wish.update": () => "Changed wish",
  "wish.got": () => "Marked as owned",
  "wish.back": () => "Back on the wishlist",
  "wish.delete": () => "Removed wish",
  "equipment.create": () => "Added equipment",
  "equipment.update": () => "Changed equipment",
  "equipment.connect": () => "Changed a camera's connection",
  "equipment.timelapse": (d) => (d.on ? "Started a camera's timelapse" : "Stopped a camera's timelapse"),
  "equipment.camera_options": () => "Changed a camera's options",
  "equipment.free_space": () => "Freed up space of a camera's timelapse",
  "equipment.retire": () => "Stopped using equipment",
  "equipment.restore": () => "Using equipment again",
  "equipment.delete": () => "Deleted equipment",
  "env_reading.create": (d) => (d.metric === "probe_c" ? "Logged probe temperature" : "Logged light"),
  "env_reading.delete": (d) => (d.metric === "probe_c" ? "Deleted a probe reading" : "Deleted a light reading"),
  "product.create": () => "Added product",
  "product.update": () => "Changed product",
  "product.open_container": () => "Opened a new container",
  "product.archive": () => "Marked product finished",
  "product.restore": () => "Put product back on the shelf",
  "product.delete": () => "Deleted product",
  "use.set": () => "Changed what was used",
  "use.log": () => "Logged what was used",
  "use.delete": () => "Removed what was used",
  "purchase.create": () => "Added purchase",
  "purchase.update": () => "Changed purchase",
  "purchase.delete": () => "Deleted purchase",
  "energy_price.set": () => "Set the electricity price",
  "energy_price.delete": () => "Removed an electricity price",
  "market_price.set": () => "Set a market price",
  "market_price.delete": () => "Removed a market price",
  "node.adopt": () => "Adopted node",
  "node.bindings": () => "Changed sensor assignments",
  "node.verify": () => "Verified node sensors",
  "node.calibrate": (d) => T.calibrated(d.entity_id ? entityWords(String(d.entity_id)) : T.probe),
  "node.identify": () => "Blinked node light",
  "node.test_light": () => "Tested node status light",
  "node.button": (d) => {
    if (d.result !== "ignored") return d.kinds ? T.press.logged(press(d)) : T.press.pressed;
    return T.press.ignored(
      d.reason === "newer_log" ? T.press.newer : T.press.already(press(d), Math.round(num(d.minutes_ago) || 0)),
    );
  },
  "node_template.create": () => T.templateAdded,
  "node_template.update": () => T.templateChanged,
  "node_template.delete": (d) => T.templateDeleted(num(d.nodes) || 0),
  "node.apply_template": (d) => T.templateApplied(String((d.template as { name?: string } | undefined)?.name ?? "")),
  "node.pot": () => T.potChanged,
  "external_device.create": () => T.deviceAdded,
  "external_device.update": () => T.deviceChanged,
  "external_device.delete": () => T.deviceDeleted,
  "external_login.create": () => T.loginAdded,
  "external_login.update": () => T.loginChanged,
  "external_login.password": () => T.loginPassword,
  "external_login.delete": () => T.loginDeleted,
  "plant.dry_level": (d) => (d.answer === "accept" ? T.dryLevelSet(num(d.pct)) : T.dryLevelKept(num(d.pct))),
  "safety.ack": () => SA.ack,
  "safety.silence": (d) => SA.silence(num(d.minutes) || 15),
  "safety.maintenance": (d) =>
    num(d.minutes) === 0 ? SA.maintEnd(safetyScope(d.scope)) : SA.maintStart(safetyScope(d.scope), num(d.minutes)),
  "safety.test_mode": (d) =>
    d.action === "stop" ? SA.testStop : SA.testStart(d.entity ? entityWords(String(d.entity)) : T.probe),
  "safety.test_record": (d) =>
    SA.testRecord(String(d.result ?? "passed"), d.entity_id ? entityWords(String(d.entity_id)) : T.probe),
};

export const entryWhat = (e: ActivityEntry): string => (WHAT[e.action] ?? (() => e.action))(e.data, e.time);
/** The row's line: "Logged Top up · DWC tote A". */
export const entryLine = (e: ActivityEntry): string =>
  e.target ? `${entryWhat(e)} · ${e.target.label}` : entryWhat(e);

/** An assistant's own words for why, if it gave any. Shown as they are, as plain text. */
export const saidReason = (r: D | null): string | null => (typeof r?.text === "string" && r.text ? r.text : null);

/** Why, as one sentence: the assistant's words, or the automation's: "pH 6.9 is above the target 5.8 – 6.3". */
export function reasonText(r: D | null): string | null {
  if (!r) return null;
  const said = saidReason(r);
  if (said) return said;
  const metric = metricName[String(r.metric)] ?? String(r.metric ?? "");
  if (r.cleared) return T.cleared(metric);
  if (typeof r.value !== "number") return null;
  const range = r.range as { min: number; max: number } | null;
  const value = Number(measuredText(String(r.metric), r.value, range ? [range.min, range.max] : []));
  if (!range) return T.noTarget(metric, value);
  // Compared as measured, shown rounded.
  if (r.value > range.max) return T.above(metric, value, range.min, range.max);
  if (r.value < range.min) return T.below(metric, value, range.min, range.max);
  return T.inRange(metric, value, range.min, range.max);
}

const show = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return Array.isArray(v) ? v.map(show).join(", ") : JSON.stringify(v);
  return String(v);
};

/** A pot node setting's value in words; null for any other field. */
function potValue(field: string, v: unknown): string | null {
  const P = strings.nodes.pot;
  if (field === "trigger" && v && typeof v === "object") {
    const t = v as { mode?: string; days?: number };
    return t.mode === "now" ? T.triggerNow : t.mode === "after_days" ? T.triggerAfter(num(t.days)) : T.triggerOff;
  }
  if (field === "button") return T.buttonWords[String(v)] ?? String(v);
  if (field === "ports" && v && typeof v === "object") {
    const p = v as { a?: string; b?: string };
    return T.portSides(P.portKinds[String(p.a)] ?? String(p.a), P.portKinds[String(p.b)] ?? String(p.b));
  }
  if (field === "report_s" && typeof v === "number") return wake(v);
  if (field === "pot_type") return P.potTypes[String(v)] ?? String(v);
  return null;
}

/** Entries whose changes are a pot node's settings or a node template's: their field names and values are in words. */
const isPotEntry = (action?: string) =>
  action === "node.pot" || action === "node.apply_template" || !!action?.startsWith("node_template.");

/** data.changes as lines: "Name: Before → After". `action` picks the pot node wording for its own entries. */
export function changeLines(d: D, action?: string): string[] {
  const c = d.changes as Record<string, [unknown, unknown]> | undefined;
  if (!c) return [];
  const pot = isPotEntry(action);
  return Object.entries(c).map(([field, [a, b]]) => {
    const name = (pot ? T.potFields[field] : undefined) ?? T.fields[field] ?? field;
    const fmt = field === "stage" ? stage : (v: unknown) => (pot ? potValue(field, v) : null) ?? show(v);
    return `${name}: ${fmt(a)} → ${fmt(b)}`;
  });
}

/** Where a target opens in the app; null when it has no page. An area opens its room, at the area. */
export function targetPath(target: ActivityEntry["target"], placeId?: string | null): string | null {
  const t = target?.gone ? target.moved_to : target;
  if (!t) return null;
  if (t.type === "area") return placeId ? areaHref(placeId, t.id) : null;
  const to: Record<string, string> = {
    plant: "/plants/",
    system: "/systems/",
    location: "/places/",
    vessel: "/vessels/",
    batch: "/batches/",
    species: "/settings/species/",
    equipment: "/equipment/",
    guide: "/guides/",
  };
  return to[t.type] ? `${to[t.type]}${t.id}` : null;
}
