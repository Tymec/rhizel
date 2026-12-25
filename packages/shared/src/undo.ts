import { z } from "zod";
import type { ActivityAction } from "./activity.js";

/** How long after a change it can be undone from Activity. Bringing back an ended plant has no limit. */
export const UNDO_DAYS = 7;

/** The changes undo can take back. Everything else a change wrote (its room, its wish) goes along with these. */
export const UNDO_ACTIONS = [
  "plant.create",
  "plant.move",
  "plant.stage",
  "plant.end",
  "batch.count",
  "batch.graduate",
  "guide.create",
  "guide.update",
  "guide.delete",
] as const satisfies readonly ActivityAction[];
export type UndoAction = (typeof UNDO_ACTIONS)[number];
export const isUndoAction = (a: string): a is UndoAction => (UNDO_ACTIONS as readonly string[]).includes(a);

/** Something the app can open. */
export type UndoRef = { type: string; id: string; label: string };

/** One line of the check: what happens, and a smaller line under it. */
export type UndoLine = { text: string; detail?: string };

/** Why something can't be undone, what to do about it, and the page to do it on. All plain sentences. */
export type UndoBlock = { why: string; next: string | null; open: UndoRef | null };

/** One change of the undo, in the order they are undone (newest first). */
export type UndoPart = {
  /** The Activity entry this part takes back. */
  entry_id: string;
  action: UndoAction;
  target: UndoRef | null;
  can: boolean;
  /** What changes back (empty when it can't). */
  changes: UndoLine[];
  /** What is kept although it came after the change. */
  stays: UndoLine[];
  blocked: UndoBlock | null;
};

export type UndoPreview = {
  entry_id: string;
  all: boolean;
  /** How many parts can be undone. */
  can: number;
  parts: UndoPart[];
  /** The parts that can be undone, told together (seedlings of one batch in one line). */
  changes: UndoLine[];
  stays: UndoLine[];
  /** Set when nothing can be undone. */
  refusal: UndoBlock | null;
  /** Send it back with the undo: if anything here would come out differently by then, nothing is undone. */
  check: string;
};

export type UndoResult = Omit<UndoPreview, "check" | "refusal"> & {
  /** The new Activity entries, one per undone part, in the order of `parts`. */
  entries: { id: string; undoes: string }[];
};

/** Query of the check, `?all=true`: with everything done together with this change. */
export const UndoQuerySchema = z.object({
  all: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export const UndoSchema = z.strictObject({
  all: z.boolean().optional(),
  /** `check` of the preview the grower saw. Left out, whatever can be undone now is undone. */
  check: z.string().max(100).optional(),
});
export type UndoInput = z.input<typeof UndoSchema>;

/** On an Activity entry: can it be undone (`together`: undoable changes done with it, itself included)? */
export type EntryUndo = { can: true; together: number } | { can: false; why: string };

/** How to change it now, when undo can't. */
const INSTEAD: Record<UndoAction, string> = {
  "plant.create": "To take it out of your plants now, use End plant on the plant's page.",
  "plant.move": "To change this now, use Move on the plant's page.",
  "plant.stage": "To change this now, use New stage on the plant's page.",
  "plant.end": "To get it back now, use Bring back on the plant's page.",
  "batch.count": "To change this now, record a new count on the batch's page.",
  "batch.graduate": "To put a seedling back now, use Put back in batch on the plant's page.",
  "guide.create": "To remove the guide now, delete it on its page.",
  "guide.update": "To change this now, edit the guide on its page.",
  "guide.delete": "To have the guide again, write a new one.",
};

const DELETE_IT = "This can't be undone here. You can delete it where it was logged.";

/** Changes with a way back of their own. */
const OWN_WAY: Partial<Record<ActivityAction, string>> = {
  "plant.bring_back": "This can't be undone here. Use End plant on the plant's page.",
  "wish.got": "This can't be undone here. Put the wish back from the wishlist.",
  "packet.use_up": "This can't be undone here. Restore the packet on its page.",
  "product.archive": "This can't be undone here. Restore the product on its page.",
  "equipment.retire": "This can't be undone here. Restore the equipment on its page.",
  "care.log": DELETE_IT,
  "reading.add": DELETE_IT,
  "journal.add": DELETE_IT,
  "photo.add": DELETE_IT,
  "harvest.add": DELETE_IT,
  "health_score.add": DELETE_IT,
  "treatment.add": DELETE_IT,
  "use.log": DELETE_IT,
  "env_reading.create": DELETE_IT,
  "purchase.create": DELETE_IT,
};

/** "a", "a and b", "a, b and c". */
export const wordList = (w: string[]) => (w.length < 2 ? (w[0] ?? "") : `${w.slice(0, -1).join(", ")} and ${w.at(-1)}`);

export const UNDO_MESSAGES = {
  tooOld: `Undo is for the last ${UNDO_DAYS} days.`,
  already: "This is already undone.",
  isUndo: "An undo can't be undone.",
  before: "Logged before undo was added, so Rhizel doesn't know everything it changed.",
  noneCan: "None of these changes can be undone now.",
  moved: "Something changed since you looked. Check again before undoing.",
  gone: "There is no such entry in Activity.",
  instead: (a: UndoAction) => INSTEAD[a],
  noUndo: (a: string) => OWN_WAY[a as ActivityAction] ?? "This kind of change can't be undone.",

  plantGone: (plant: string) => `${plant} isn't in your plants any more.`,
  batchGone: "The seed batch isn't there any more.",
  ended: (plant: string) => `${plant} has ended since.`,
  endedNext: "Bring it back first, then undo this.",
  undoLaterFirst: "Undo that change first.",

  movedLater: (plant: string) => `${plant} was moved again later.`,
  placeGone: (place: string) => `${place || "Its old place"} isn't there any more.`,
  placeRetired: (place: string) => `${place} has been retired or archived since.`,
  placeTaken: (place: string, plant: string) => `${place} has ${plant} now.`,
  placeTakenNext: (plant: string) => `Move ${plant} first, or use Move to put this plant somewhere else.`,

  stageLater: (plant: string) => `${plant} got another stage later.`,
  stagesChanged: (plant: string) => `The stages of ${plant} were changed since.`,

  backAlready: (plant: string) => `${plant} is already back.`,
  endedLater: (plant: string) => `${plant} was brought back and ended again since.`,
  bringBackNext: "Use Bring back on the plant's page and choose where it goes.",

  countGone: "That count isn't there any more.",
  countTooFew: "Seedlings left the batch after this count, and the count before it has too few for that.",
  countTooFewNext: "Record a new count instead.",
  totalsChanged: "The batch's given away or composted numbers were changed since.",

  /** `why`: "Basil 3 has 1 care log and 2 photos since". */
  hasSince: (plant: string, what: string[]) => `${plant} has ${wordList(what)} since it was added.`,
  batchCantHold: (plant: string, what: string[]) => `${plant} has ${wordList(what)}. A seed batch can't hold that.`,
  deleteFirst: (plant: string, what: string[]) =>
    `Delete the ${wordList(what)} on ${plant} first, or leave it a plant.`,
  endInstead: "Use End plant instead: it keeps the plant's history.",
  guideGone: "That guide isn't there any more.",
  guideBack: "That guide is already back.",
  guideChanged: "This guide was changed since.",
  guideChangedNext: "Edit it on its page instead.",
  guidePhotos: "Photos were added to this guide since.",
  guidePhotosNext: "Delete the guide on its page if you don't want it.",
  potUsed: (pot: string) => `${pot}, the pot made for it, has been used for something else since.`,
} as const;
