import { count } from "./count";

/** The new-user audit: the welcome guide, the More page, Extras, the short Add plant and the plant page's focus card. */
export const welcome = {
  title: "Welcome",
  sub: "Three steps and Rhizel starts reminding you.",
  steps: {
    plant: { title: "Add your first plant", sub: "Its name and where it lives. That's all." },
    care: {
      title: "Log care once",
      sub: 'Tap "Watered" the next time you water.',
      done: "Logged. It's one tap every time.",
    },
    reminders: { title: "Turn on reminders", sub: "A nudge on this phone when something is due." },
  },
  plantDone: (name: string, where: string | null) => (where ? `${name} · ${where}` : name),
  careAsk: (name: string) => `Did you water ${name} today?`,
  watered: "Watered",
  addPlant: "Add a plant",
  turnOn: "Turn on",
  remindersPc: "A nudge in this browser or on your phone when something is due.",
  sideDoors: {
    many: "I have many plants: add several at once",
    water: "I grow in water or hydroponics",
    backup: "Bring back a backup",
  },
  hide: "Hide this guide",
  showAgain: "Show the welcome guide again",
  showAgainHint: "It comes back on Today until you finish it or hide it again.",
  comingUp: "Coming up",
  focusLabel: "What it needs now",
  dueNow: "due now",
  inDays: (n: number) => `in ${count(n, "day")}`,
} as const;

export const more = {
  title: "More",
  rows: {
    alerts: { title: "Alerts", sub: "Readings and node problems" },
    safety: { title: "Safety", sub: "Leak tests, sensors" },
    activity: { title: "Activity", sub: "Everything that was logged or changed" },
    gallery: { title: "Gallery", sub: "Every photo in one place" },
    costs: { title: "Costs", sub: "What you spent and what it gave back" },
    settings: { title: "Settings", sub: "Look, notifications, extras, backups" },
  },
  alertsSub: (n: number) => (n > 0 ? `${n} ${n === 1 ? "needs" : "need"} a look` : "Nothing needs a look"),
  safetySub: (state: "ok" | "warn" | "danger") =>
    state === "danger" ? "Emergency" : state === "warn" ? "Needs attention" : "All good · leak tests, sensors",
  versionLine: (v: string) => `Rhizel ${v}`,
  whatsNew: "What's new",
  button: "More",
  buttonLabel: (alerts: number) => (alerts > 0 ? `More, ${count(alerts, "alert")}` : "More"),
  moreGroup: "More",
} as const;

export const extras = {
  title: "Extras",
  intro:
    "Rhizel starts as a plant-care list. Turn on the rest when you want it; turning one off hides it and keeps its data.",
  introPhone: "Turn on what you use",
  rows: {
    costs: { title: "Costs", sub: "Prices on plants, seeds and gear, receipts, electricity. Adds the Costs page." },
    supplies: {
      title: "Supplies and wishlist",
      sub: "Nutrients and other products on the shelf, and plants and seeds you want.",
    },
    nodes: {
      title: "Sensor nodes",
      sub: "Readings from sensor boards, with charts, alerts and safety checks. Adds Alerts and Safety.",
    },
    assistants: {
      title: "Assistants",
      sub: "Keys that let an AI assistant check what's due and log for you.",
    },
  },
  phoneSubs: {
    costs: "Prices, receipts, electricity",
    supplies: "Nutrients on the shelf, seeds to get",
    nodes: "Readings, alerts and safety checks",
    assistants: "Let an AI assistant read and log for you",
  },
  lockedNodes: "Stays on while you have sensor nodes. Remove them first.",
  lockedAssistants: "Stays on while an assistant key works. Revoke it first.",
  offNotice: (name: string) => `${name} is disabled`,
  enable: "Enable",
  costsOff: "Costs is disabled",
  costsOffSub: "Turn it on in Settings › Extras to see prices and the Costs page.",
  on: "Enabled",
  off: "Disabled",
} as const;

export const shortAdd = {
  what: "What is it?",
  whatExample: "for example Monstera",
  pickOne: "Pick the one that fits.",
  noMatch: (typed: string) => `Nothing called "${typed}" in the list yet. Add it with "Not in the list".`,
  change: "Change",
  notInList: "Not in the list",
  name: "Its name",
  nameHint: "Filled in for you. Change it if you have more than one.",
  where: "Where does it live?",
  soil: "In a pot with soil",
  soilSub: "Rhizel makes the pot for you",
  water: "In water",
  waterSub: "A jar, a vase, a glass",
  setUp: "Somewhere I already set up",
  setUpSub: "Pick a pot or system",
  room: "Room",
  newRoom: "New room",
  home: "Home",
  moreDetails: "More details",
  moreDetailsSub: (price: boolean) => (price ? "came from, since, price, notes" : "came from, since, notes"),
  reminders: (kind: "water" | "water_change", n: number) =>
    kind === "water"
      ? `Reminders start on their own: water about every ${n} days.`
      : `Reminders start on their own: change the water about every ${n} days.`,
  submit: "Add plant",
  noPlantsYet: "No plants yet. Add the first one.",
  justForLooks: "Just for looks",
  justForLooksSub: "No stages, feeding or harvests",
} as const;

export const plantFocus = {
  due: (kind: string) => `${kind} today`,
  late: (kind: string, days: number) => `${kind} · ${count(days, "day")} late`,
  /** `done` is the kind's past-tense word ("Watered"), when it has one. */
  lastDone: (days: number, done?: string) => {
    const word = done ? done.toLowerCase() : "done";
    return days <= 0 ? `Last ${word} today` : `Last ${word} ${count(days, "day")} ago`;
  },
  nothing: (kind: string, days: number) => `Nothing needed · ${kind.toLowerCase()} in ${count(days, "day")}`,
  comingUp: "Coming up",
  focusLabel: "What it needs now",
  dueNow: "due now",
  inDays: (n: number) => `in ${count(n, "day")}`,
  moreCare: "More care",
  menu: "Plant actions",
  whatDidYouDo: "What did you do?",
  day: (n: number) => `day ${n}`,
  change: "Change",
  species: "Species",
  aboutPlant: "About this plant",
  /** What the fold holds, as its small note: "stage, targets, costs". */
  aboutSub: (parts: { stage: boolean; costs: boolean }) =>
    [parts.stage ? "stage" : "species", "targets", ...(parts.costs ? ["costs"] : [])].join(", "),
  care: "Care",
  thePlant: "The plant",
  healthProblem: "Health problem",
  newStage: "New stage",
  doneLabel: {
    water: "Watered",
    fertilize: "Fed",
    prune: "Pruned",
    repot: "Repotted",
    rotate: "Turned",
    wipe_leaves: "Wiped",
    change_water: "Changed",
    mist: "Misted",
    top_up: "Topped up",
  } as Record<string, string>,
  doneFallback: "Done",
} as const;
