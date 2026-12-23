import { count } from "./count";

export const activity = {
  activity: {
    title: "Activity",
    button: "Activity",
    sub: "What was done, by whom and why",
    /** A custom reminder whose own words weren't kept with the entry. */
    reminder: "Reminder",
    who: { everyone: "Everyone", user: "You", assistant: "Assistant", automation: "Automation", system: "System" },
    filterWho: "Who",
    allRooms: "All rooms",
    room: "Room",
    upTo: "Up to",
    showOlder: "Show older",
    empty: "Nothing here yet. Changes you, an assistant or an automation make show up here.",
    noMatch: "Nothing matches these filters.",
    details: "Details",
    pick: "Pick an entry to see the details.",
    whoLabel: "Who",
    whatLabel: "What",
    whyLabel: "Why",
    changeLabel: "Change",
    causedBy: "Caused by",
    alsoDone: "Done together",
    open: (label: string) => `Open ${label}`,
    via: (label: string) => `via ${label}`,
    actor: (type: string, label: string) =>
      type === "user"
        ? "You"
        : `${({ assistant: "Assistant", automation: "Automation", system: "System" } as Record<string, string>)[type] ?? type} · ${label}`,
    plants: (n: number) => `Added ${count(n, "plant")}`,
    movedOn: (n: number) => `Moved on ${count(n, "plant")}`,
    putBack: (name: string) => (name ? `Put ${name} back in the batch` : "Put a plant back in the batch"),
    /** An undo's own entry, by the change it took back: "Move undone, back in Window pot 2". */
    undone: (action: string, { place, stage }: { place?: string; stage?: string }) => {
      const what =
        {
          "plant.create": "Adding undone",
          "plant.move": "Move undone",
          "plant.stage": "Stage undone",
          "batch.count": "Count undone",
          "batch.graduate": "Moving on undone",
        }[action] ?? "Undone";
      if (place) return `${what}, back in ${place}`;
      return stage ? `${what}, ${stage.toLowerCase()} again` : what;
    },
    /** "Undo this" and "Undo all N" in an entry's details, the check before it and the marks after it. */
    undo: {
      one: "Undo this",
      all: (n: number) => `Undo all ${n}`,
      badge: "Undone",
      partly: "Partly undone",
      by: (partly: boolean, when: string, who: string) => `${partly ? "Partly undone" : "Undone"} ${when} by ${who}`,
      undoes: "Undid",
      title: "Undo this change?",
      titleAll: (n: number) => `Undo all ${n} changes?`,
      refused: "This can't be undone",
      changes: "What will change",
      stays: "What stays",
      blocked: "Can't be undone",
      part: (action: string, name: string) => {
        const what =
          {
            "plant.create": "Added",
            "plant.move": "Move",
            "plant.stage": "Stage",
            "plant.end": "Ending",
            "batch.count": "Count",
            "batch.graduate": "Moving on",
          }[action] ?? "Change";
        return name ? `${name} · ${what}` : what;
      },
      confirm: "Undo",
      confirmSome: (n: number) => `Undo ${count(n, "change")}`,
      done: (n: number) => (n === 1 ? "Change undone" : `${n} changes undone`),
    },
    movedNotes: (n: number) => (n === 1 ? "1 note moved to the batch" : `${n} notes moved to the batch`),
    /** An older entry, from when notes went into Activity instead of the batch. */
    keptNote: (when: string, text: string) => `Note, ${when}: “${text}”`,
    keptRule: (what: string, every: number | null) =>
      every ? `Reminder: ${what} every ${every === 1 ? "day" : `${every} days`}` : `Reminder: ${what}`,
    keptTask: (what: string, due: string, skipped: boolean) => `${skipped ? "Skipped" : "Done"}: ${what}, due ${due}`,
    /** A pot node's button (what it logged, or why a press did nothing) and the pot node's own settings. */
    press: {
      done: { water: "watered", top_up: "topped up", fertilize: "fed", mist: "misted", check: "checked" } as Record<
        string,
        string
      >,
      logged: (what: string) => `${what.replace(/^./, (c) => c.toUpperCase())} with the button`,
      ignored: (why: string) => `Button ignored: ${why}`,
      already: (what: string, minutes: number) => `already ${what} ${minutes < 1 ? "just now" : `${minutes} min ago`}`,
      newer: "logged later in the app",
      pressed: "Pressed the node's button",
      closed: (kind: string) => `${kind} done`,
      closedMany: "Tasks done",
      skipped: (kind: string) => `${kind} left out: logged a moment ago`,
    },
    templateDeleted: (nodes: number) =>
      `Deleted node template${nodes > 0 ? ` (${count(nodes, "node")} keep${nodes === 1 ? "s" : ""} their own copy)` : ""}`,
    templateApplied: (name: string) => (name ? `Applied the node template ${name}` : "Applied a node template"),
    dryLevelSet: (pct: number) => `Dry level set to ${pct} %`,
    dryLevelKept: (pct: number) => `Turned down a dry level of ${pct} %`,
    templateAdded: "Added node template",
    templateChanged: "Changed node template",
    potChanged: "Changed pot node settings",
    /** An external device (a plug or sensor read over MQTT) and its broker login. */
    deviceAdded: "Added external device",
    deviceChanged: "Changed external device",
    deviceDeleted: "Deleted external device",
    loginAdded: "Added a broker login for devices",
    loginChanged: "Changed a broker login for devices",
    loginPassword: "Made a new password for a broker login",
    loginDeleted: "Deleted a broker login for devices",
    portSides: (a: string, b: string) => `A ${a}, B ${b}`,
    triggerOff: "Off",
    triggerNow: "At once",
    triggerAfter: (days: number) => `After ${days} d`,
    buttonWords: {
      watered: "Water or top up",
      fed: "Fed",
      misted: "Misted",
      checked: "Checked",
      nothing: "Nothing",
    } as Record<string, string>,
    hidden: "(hidden)",
    probe: "probe",
    calibrated: (sensor: string) => `Calibrated ${sensor}`,
    notPlaced: "Not placed",
    above: (metric: string, value: number, min: number, max: number) =>
      `${metric} ${value} is above the target ${min} – ${max}`,
    below: (metric: string, value: number, min: number, max: number) =>
      `${metric} ${value} is below the target ${min} – ${max}`,
    inRange: (metric: string, value: number, min: number, max: number) =>
      `${metric} ${value} is back in ${min} – ${max}`,
    cleared: (metric: string) => `No ${metric} reading is left`,
    noTarget: (metric: string, value: number) => `${metric} ${value}, no target set`,
    fields: {
      score: "Score",
      name: "Name",
      notes: "Notes",
      sort: "Order",
      location_id: "Room",
      rack_id: "Rack",
      container: "Container",
      water_risk_override: "Water risk",
      status: "Status",
      layout: "Spots",
      dims_cm: "Size",
      cultivar: "Cultivar",
      species_id: "Plant kind",
      care_overrides: "Care targets",
      stage: "Stage",
      kind: "Kind",
      medium: "Medium",
      time: "Time",
      count: "Count",
      weight_g: "Weight",
      fruits_g: "Fruits",
      quality: "Quality",
      note: "Note",
      text: "Text",
      caption: "Caption",
      every_days: "Every",
      enabled: "Enabled",
      topics: "Receives",
      url: "Link",
      fail_url: "Fail link",
      every_min: "Every (min)",
      timeout_s: "Timeout (s)",
      retries: "Retries",
      retry_delay_s: "Retry wait (s)",
      timezone: "Timezone",
      digest_time: "Digest time",
      quiet_hours: "Quiet hours",
      escalate_after_days: "Late after (days)",
    } as Record<string, string>,
    /** Field names of a pot node's settings and of a node template: only those entries use them. */
    potFields: {
      name: "Name",
      icon: "Icon",
      pot_type: "Pot kind",
      ports: "Ports",
      trigger: "When it's due",
      button: "Button",
      report_s: "Wake every",
      light: "Status light",
    } as Record<string, string>,
  },
} as const;
