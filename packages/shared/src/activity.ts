import { z } from "zod";
import type { EntryUndo } from "./undo.js";

/** How long an assistant's `reason` for a change may be. */
export const ACTIVITY_REASON_MAX = 200;

/** Who made a change (MB design §5.2). */
export const ACTOR_TYPES = ["user", "assistant", "automation", "system"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

/** Every action the activity log knows; the web has one sentence per action. */
export const ACTIVITY_ACTIONS = [
  "location.create",
  "location.update",
  "location.delete",
  "rack.create",
  "rack.update",
  "rack.delete",
  "area.create",
  "area.update",
  "area.delete",
  "area.move",
  "system.create",
  "system.update",
  "system.layout",
  "system.leak_test",
  "system.retire",
  "species.create",
  "species.update",
  "species.sync",
  "vessel.create",
  "vessel.update",
  "batch.create",
  "batch.update",
  "batch.count",
  "batch.graduate",
  "packet.create",
  "packet.update",
  "packet.use_up",
  "packet.restore",
  "packet.delete",
  "plant.create",
  "plant.update",
  "plant.move",
  "plant.stage",
  "plant.end",
  "plant.bring_back",
  "plant.recovery_start",
  "plant.recovery_update",
  "plant.recovery_end",
  "harvest.add",
  "harvest.update",
  "harvest.delete",
  "health_issue.add",
  "health_issue.update",
  "health_issue.resolve",
  "treatment.add",
  "treatment.delete",
  "health_score.add",
  "health_score.update",
  "health_score.delete",
  "journal.add",
  "journal.update",
  "journal.delete",
  "journal.restore",
  "journal.purge",
  "photo.add",
  "photo.update",
  "photo.delete",
  "care.log",
  "care.delete",
  "reading.add",
  "reading.delete",
  "rule.create",
  "rule.update",
  "rule.delete",
  "task.done",
  "task.snooze",
  "task.skip",
  "task.open",
  "task.update",
  "task.close",
  "task.reopen",
  "settings.update",
  "notify_target.create",
  "notify_target.update",
  "notify_target.delete",
  "heartbeat.update",
  "push_device.create",
  "push_device.update",
  "push_device.delete",
  "key.create",
  "key.revoke",
  "password.change",
  "password.recover",
  "backup.create",
  "backup.restore",
  "node.add",
  "node.update",
  "node.attach",
  "node.detach",
  "node.remove",
  "node.password",
  "sim.create",
  "sim.remove",
  "sim.inject",
  "guide.create",
  "guide.update",
  "guide.delete",
  "wish.create",
  "wish.update",
  "wish.got",
  "wish.back",
  "wish.delete",
  "equipment.create",
  "equipment.update",
  "equipment.connect",
  "equipment.timelapse",
  "equipment.camera_options",
  "equipment.free_space",
  "equipment.retire",
  "equipment.restore",
  "equipment.delete",
  "env_reading.create",
  "env_reading.delete",
  "product.create",
  "product.update",
  "product.open_container",
  "product.archive",
  "product.restore",
  "product.delete",
  "use.set",
  "use.log",
  "use.delete",
  "purchase.create",
  "purchase.update",
  "purchase.delete",
  "energy_price.set",
  "energy_price.delete",
  "market_price.set",
  "market_price.delete",
  "target.set",
  "target.reset",
  "alert.open",
  "alert.raise",
  "alert.lower",
  "alert.close",
  "alert.ack",
  "batch.ungraduate",
  "node.adopt",
  "node.bindings",
  "node.verify",
  "node.calibrate",
  "node.identify",
  "node.test_light",
  "node.button",
  "node_template.create",
  "node_template.update",
  "node_template.delete",
  "node.apply_template",
  "node.pot",
  "plant.dry_level",
  "safety.ack",
  "safety.silence",
  "safety.maintenance",
  "safety.test_mode",
  "safety.test_record",
  "external_device.create",
  "external_device.update",
  "external_device.delete",
  "external_login.create",
  "external_login.update",
  "external_login.password",
  "external_login.delete",
  "change.undo",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export type ActivityEntry = {
  id: string;
  time: string;
  actor: { type: ActorType; id: string | null; label: string };
  action: ActivityAction;
  /**
   * The plant / system / room it's about; the label is the name at the time. `gone`: it has been removed since,
   * so there's nothing to open; `moved_to`: where it went instead (a plant put back in its batch: the batch).
   */
  target: {
    type: string;
    id: string;
    label: string;
    gone?: true;
    moved_to?: { type: string; id: string; label: string };
  } | null;
  /** The record made or changed (a maintenance row, journal entry, …); type = the timeline id prefix. */
  entry: { type: string; id: string } | null;
  place_id: string | null;
  data: Record<string, unknown>;
  /** An automation's coded values, or `text`: an assistant's own words (at most ACTIVITY_REASON_MAX). */
  reason: Record<string, unknown> | null;
  group_id: string | null;
  /** Null when this kind of change has no undo. Only a first look: the check (`…/undo`) looks at everything. */
  undo: EntryUndo | null;
  /** By which entry it was undone; `partly`: a graduation some of whose plants stay plants. */
  undone: { entry_id: string; time: string; actor: { type: ActorType; label: string }; partly?: true } | null;
  /** The entry this one undid. */
  undoes: { id: string; action: ActivityAction } | null;
};

export const ActivityQuerySchema = z.object({
  /** Opaque cursor from the previous page's `next`. */
  before: z.string().max(200).optional(),
  actor_type: z.enum(ACTOR_TYPES).optional(),
  place_id: z.uuid().optional(),
  target_type: z.string().max(40).optional(),
  target_id: z.string().max(60).optional(),
  group_id: z.uuid().optional(),
  /** Entries on or before this local day (Settings timezone). */
  until: z.iso.date({ message: "Use YYYY-MM-DD" }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ActivityQuery = z.infer<typeof ActivityQuerySchema>;

export type ActivityPage = {
  entries: ActivityEntry[];
  next: string | null;
  /** For each group on this page, how many entries of each action it has in total (also on other pages). */
  groups: Record<string, Partial<Record<ActivityAction, number>>>;
};
