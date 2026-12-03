import { CARE_KIND_WORDS } from "@rhizel/shared";

export const care = {
  care: {
    title: "Care",
    noReminder: "no reminder",
    every: (n: number) => `every ${n} d`,
    everyLearned: (n: number) => `every ~${n} d (learned)`,
    save: (_kind: string) => "Save",
    toast: (kind: string, place: string) => `${kind} · ${place}`,
    penMismatch: (metric: string, hand: number, node: number) =>
      `Pen and node disagree on ${metric} (${hand} vs ${node}). Consider calibrating`,
    calibrate: "Calibrate",
    litres: "Litres",
    ph: "pH",
    ec: "EC",
    water_c: "Water °C",
    product: "Product",
    ml: "Amount",
    phBefore: "pH before",
    phAfter: "pH after",
    ecBefore: "EC before",
    ecAfter: "EC after",
    alsoMeasured: "Measured too",
    reservoirShared: (n: number) => (n === 1 ? "Reservoir care · 1 plant" : `Reservoir care · shared by ${n} plants`),
    /** Places card status (UI design §6.4): "Reading 1 d late", "Top up due today", "Water due in 2 d". */
    statusWords: (kind: string, daysLeft: number) =>
      daysLeft < 0
        ? `${kind} ${-daysLeft} d late`
        : daysLeft === 0
          ? `${kind} due today`
          : `${kind} due in ${daysLeft} d`,
    more: (n: number) => `+${n} more`,
    /** Propagate pill (UI design §11.6): "Mist today", "Mist 2 d late", "In 3 d". */
    pill: (kind: string, daysLeft: number) =>
      daysLeft < 0 ? `${kind} ${-daysLeft} d late` : daysLeft === 0 ? `${kind} today` : `In ${daysLeft} d`,
    readingLine: (ph: number | undefined, ec: number | undefined, when: string) =>
      [ph !== undefined && `pH ${ph}`, ec !== undefined && `EC ${ec}`, when].filter(Boolean).join(" · "),
  },
  readings: {
    title: "Readings",
    measured: (when: string) => `Manual · measured ${when}`,
    none: "No readings yet",
    log: "Log reading",
    metric: { ph: "pH", ec: "EC", water_c: "Water temp" } as Record<string, string>,
    range: (lo: number, hi: number, unit?: string) => `${lo}–${hi}${unit ? ` ${unit}` : ""}`,
    noTarget: "no target",
    outOfRange: "out of range",
  },
  today: {
    todo: "To do",
    comingUp: "Coming up",
    byTime: "By time",
    byTask: "By task",
    groupBy: "Group by",
    allDone: "All done for today",
    nothingSoon: "Nothing in the next two days.",
    done: (what: string) => `Done: ${what}`,
    more: "More options",
    doneToday: "Done today",
    snooze: (d: number) => (d === 1 ? "Snooze 1 day" : `Snooze ${d} days`),
    skip: "Skip this time",
    badge: (n: number) => `Today, ${n} due`,
    quickLog: "Quick log",
    dueToday: "due today",
  },
  reminders: {
    title: "Reminders",
    edit: "Edit",
    add: "Add reminder",
    kind: "What",
    text: "What to do",
    remind: "Remind me",
    noReminder: "No reminder",
    days: "Every … days",
    off: "off",
    learns: "learns from your logs",
    turnOff: "Turn off",
    turnOn: "Turn on",
    delete: "Delete reminder",
    editTitle: (kind: string) => `Reminder · ${kind}`,
  },
  scopeHistory: {
    showAll: (n: number) => `Show all ${n}`,
    showLess: "Show less",
    photos: "Photos",
    addPhoto: "Photo",
    noPhotos: "No photos yet",
  },
  plantCare: { title: "Care" },
  /** Care kinds in plain words (UI design §4). */
  careKinds: CARE_KIND_WORDS as Record<string, string>,
} as const;
