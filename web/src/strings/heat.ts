import { count } from "./count";

const batches = (n: number) => count(n, "seed batch", "seed batches");
const names = (list: string[]) =>
  list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

export const heat = {
  heat: {
    warms: {
      title: "Warms now",
      move: "Move",
      moveLabel: (name: string) => `Move ${name}`,
      none: "Nothing",
      row: (n: number, since: string | null) =>
        [n > 0 ? batches(n) : null, since && `since ${since}`].filter(Boolean).join(" · "),
    },
    move: {
      title: (name: string) => `Move ${name}`,
      sub: "What does it warm now?",
      trays: "Trays with seeds",
      others: (room: string) => `Other places in ${room}`,
      thisRoom: "this room",
      onSince: (since: string) => `on it since ${since}`,
      sownToday: "sown today",
      day: (n: number) => `day ${n}`,
      plants: (kind: string, n: number) => (n > 0 ? `${kind} · ${count(n, "plant")}` : kind),
      system: "System",
      plant: "Plant",
      comesOff: (list: string[]) => `${names(list)} ${list.length === 1 ? "comes" : "come"} off heat today.`,
      keep: "Move",
      takeOffAll: "Take off all",
      moveTo: (name: string) => `Move to ${name}`,
      moveToMany: (n: number) => `Move to ${n} places`,
      warmToo: (name: string) => `Warm ${name} too`,
      warmMany: (n: number) => `Warm ${n} places`,
      takeOne: (name: string) => `Take ${name} off`,
      takeMany: (n: number) => `Take ${n} off`,
      moved: (heater: string, list: string[]) =>
        list.length === 0 ? `${heater} warms nothing now` : `${heater} now warms ${names(list)}`,
    },
    tray: {
      put: "Put on heat",
      takeOff: "Take off heat",
      off: "Off heat",
      heaters: "Which heater?",
      moveHere: "Move it here",
      warmBoth: "Warm both trays",
      warmAll: "Warm this one too",
      on: (heater: string) => `On ${heater}`,
      under: (setTo: number | null, places: string[]) =>
        [
          setTo === null ? null : `${setTo} °C`,
          places.length === 0 ? "warms nothing now" : `now under ${names(places)}`,
        ]
          .filter(Boolean)
          .join(" · "),
    },
    task: {
      /** After "Take off heat" is done: what each mat it came off warms now. */
      done: (mats: { heater: string; places: string[] }[]) =>
        [
          "Off heat.",
          ...mats.map((m) =>
            m.places.length === 0 ? `${m.heater} warms nothing now.` : `${m.heater} now warms ${names(m.places)}.`,
          ),
        ].join(" "),
    },
    after: {
      label: "After sprouting",
      off: "Take off heat",
      keep: "Keep warm",
      help: "Keep warm: no reminder to take it off the heat mat.",
      unset: "No answer yet: you get the reminder.",
    },
    batch: {
      title: "Heat",
      days: (on: number, total: number) => `${on} of ${count(total, "day")}`,
      spanDays: (n: number) => count(n, "day"),
      on: (heater: string) => `On ${heater}`,
      off: "Off heat",
      since: (from: string) => `Since ${from}`,
      range: (from: string, to: string) => `${from} to ${to}`,
      notKnown: "Not known",
      notKnownSub: "Sown before the app kept track of heat.",
      sproutOn: (d: number) => `First sprout after ${count(d, "day")}, on heat.`,
      sproutOff: (d: number) => `First sprout after ${count(d, "day")}, off heat.`,
      sproutPart: (d: number, on: number, days: number) =>
        `First sprout after ${count(d, "day")}, ${on} of ${count(days, "day")} on heat.`,
      wholeRoom: (heaters: string[]) =>
        `${names(heaters)} warmed the whole room meanwhile. That does not count as on heat.`,
    },
    compare: {
      title: (kind: string) => `Heated or not \u00b7 ${kind}`,
      all: (kind: string) => `All ${kind} batches`,
      onHeat: (n: number) => `On heat \u00b7 ${count(n, "batch", "batches")}`,
      noHeat: (n: number) => `No heat \u00b7 ${count(n, "batch", "batches")}`,
      sprouted: (up: number, sown: number) => `${up} of ${sown} sprouted`,
      none: "none",
      rate: (percent: string, days: number | null) =>
        days === null ? percent : `${percent} \u00b7 first sprout after ${count(days, "day")}`,
      tooFew: "Too few to compare yet",
      minimum: (batchMin: number, seeds: number) =>
        `It compares from ${batchMin} batches and ${seeds} seeds on each side.`,
      caveat: "Few batches: a hint, not proof.",
      leftOut: (list: string[]) => `Not compared: ${list.join(", ")}.`,
      part: (n: number) => `${count(n, "batch", "batches")} on heat part of the time`,
      notKnown: (n: number) => `${count(n, "batch", "batches")} where heat is not known`,
      notCounted: (n: number) => `${count(n, "batch", "batches")} with no count yet`,
      wholeRoom: (n: number) =>
        `${count(n, "batch", "batches")} here had a heater warming the whole room, which does not count as on heat.`,
    },
  },
};
