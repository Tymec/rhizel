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
  },
};
