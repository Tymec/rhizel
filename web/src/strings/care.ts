import { CARE_KIND_WORDS, measuredText } from "@rhizel/shared";

export const care = {
  care: {
    title: "Care",
    /** The tray check says what to do for the pot type; a jar or a pot has no tray to look at. */
    trayCheck: {
      kratky: "Check under the jar is dry",
      water_culture: "Check under the jar is dry",
      hydroculture: "Check under the pot is dry",
      soil_pot: "Check under the pot is dry",
    } as Record<string, string>,
    noReminder: "no reminder",
    every: (n: number) => `every ${n} d`,
    everyLearned: (n: number) => `every ~${n} d (learned)`,
    save: (_kind: string) => "Save",
    /** What watches a pot's care kind: its node's readings, the schedule instead, or nothing (pot node design). */
    watch: {
      nodeFallback: "the pot node",
      watchedBy: (node: string) => `watched by ${node}`,
      notWatched: (kind: string) => `${kind}: not watched`,
      /** Why a node isn't watching; the sentence goes on in the schedule line or the hint. */
      offline: (node: string, since: string | null) =>
        since ? `${node} has been offline since ${since}` : `${node} is offline`,
      uncalibrated: (node: string) => `${node}'s moisture probe isn't calibrated yet`,
      unverified: (node: string) => `${node}'s water float isn't confirmed yet`,
      triggerOff: (node: string) => `${node} isn't set to make tasks yet`,
      onSchedule: (days: number, why: string) => `Every ${days} d while ${why}`,
      checkGauge: "Check the water gauge yourself.",
      checkSoil: "Check the soil yourself.",
    },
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
    /** The same heading for a soil pot, which has no reservoir. */
    potShared: (n: number) => (n === 1 ? "Pot care" : `Pot care · shared by ${n} plants`),
    /**
     * Places card status (UI design §6.4): "Reading 1 d late", "Top up due today", "Water due in 2 d". The when-part
     * holds together with no-break spaces, so a long reminder never wraps as "… 2 d / late".
     */
    statusWords: (kind: string, daysLeft: number) =>
      daysLeft < 0
        ? `${kind} ${-daysLeft}\u00A0d\u00A0late`
        : daysLeft === 0
          ? `${kind} due\u00A0today`
          : `${kind} due\u00A0in\u00A0${daysLeft}\u00A0d`,
    more: (n: number) => `+${n}\u00A0more`,
    /** Propagate pill (UI design §11.6): "Mist today", "Mist 2 d late", "Mist in 3 d". */
    pill: (kind: string, daysLeft: number) =>
      daysLeft < 0 ? `${kind} ${-daysLeft} d late` : daysLeft === 0 ? `${kind} today` : `${kind} in ${daysLeft} d`,
    readingLine: (ph: number | undefined, ec: number | undefined, when: string) =>
      [ph !== undefined && `pH ${measuredText("ph", ph)}`, ec !== undefined && `EC ${measuredText("ec", ec)}`, when]
        .filter(Boolean)
        .join(" · "),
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
    groupByTask: "Group by task",
    groupByTime: "Group by time",
    allDone: "All done for today",
    nothingSoon: "Nothing in the next two days.",
    done: (what: string) => `Done: ${what}`,
    /** One quiet line per pot whose node isn't watching and that has no schedule to fall back on. */
    notWatched: (why: string) => `isn't watched: ${why}.`,
    /** The pot's name and room when two not-watched pots share a name. */
    notWatchedIn: (pot: string, room: string) => `${pot} (${room})`,
    notWatchedSubject: "its node",
    more: "More options",
    doneToday: "Done today",
    snooze: (d: number) => (d === 1 ? "Snooze 1 day" : `Snooze ${d} days`),
    skip: "Skip this time",
    badge: (n: number) => `Today, ${n} due`,
    quickLog: "Quick log",
    dueToday: "due today",
  },
  away: {
    title: "I'm away",
    rowSub: "Only serious notifications until you're back",
    until: "Away until",
    paused: "Paused",
    pausedText:
      "Care reminders, pH or EC off target, and smaller warnings such as a low battery or a failed backup. They wait in the app and stay out of the daily digest; a warning still there when you're back is sent then. Nothing is skipped or marked done.",
    never: "Never paused",
    neverText:
      "Urgent alerts such as a leak, low water or water too hot, and a sensor node that stops reporting or a water level sensor with a fault. Safety checks stay due, including “check that every tray is dry”.",
    unchanged: "Not changed",
    unchangedText: "Pumps, interlocks and limits. Away mode only changes notifications.",
    start: "Start away mode",
    save: "Save",
    cardTitle: (day: string) => `Away until ${day}`,
    cardText:
      "Only serious things reach you: Urgent alerts, low water, tray checks, and a sensor node that stops reporting or a water level sensor with a fault. The rest waits here.",
    back: "I'm back",
    pausedFold: "Paused while you're away",
    taskCount: (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`,
    welcomeTitle: "Welcome back",
    cameDue: (n: number) => `${n} ${n === 1 ? "task" : "tasks"} came due while you were away.`,
    late: (n: number) => `${n} tasks are late`,
    showAll: "Show them all",
    activityOn: "Away mode set",
    activityOff: "Away mode ended",
  },
  catchUp: {
    title: "Catch up",
    cameDue: (n: number) => `${n} ${n === 1 ? "task" : "tasks"} came due while you were away`,
    late: (n: number) => `${n} ${n === 1 ? "task is" : "tasks are"} late`,
    intro: "Ticked tasks are skipped this time: their count starts again from today. The rest stay in To do.",
    skipHeading: (n: number) => `Skip this time · ${n}`,
    stayHeading: (n: number) => `Stay in To do · ${n}`,
    skipLine: (what: string) => `Skip this time: ${what}`,
    more: (n: number) => `+${n}`,
    note: "Alerts and safety checks, such as “check that every tray is dry”, are never part of catch-up.",
    skip: (n: number) => `Skip ${n} ${n === 1 ? "task" : "tasks"}`,
    skipped: (n: number) => `${n} ${n === 1 ? "task" : "tasks"} skipped`,
    queued: (n: number) => `Catch up · ${n} ${n === 1 ? "task" : "tasks"} skipped`,
    nothing: "Nothing is late.",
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
  },
  plantCare: { title: "Care" },
  /** Care kinds in plain words (UI design §4). */
  careKinds: CARE_KIND_WORDS as Record<string, string>,
} as const;
