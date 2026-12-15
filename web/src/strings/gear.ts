import type { EquipmentKind, ProductRole, ProductUnit } from "@rhizel/shared";
import { count } from "./count";
import { STAGES } from "./stages";

const ROLES: Record<ProductRole, string> = {
  nutrient: "Nutrients",
  supplement: "Supplements",
  ph_down: "pH down",
  ph_up: "pH up",
  sanitiser: "Sanitiser",
  pest: "Pest & disease",
  medium: "Growing medium",
  other: "Other",
};
const ROLE_ONE: Record<ProductRole, string> = {
  nutrient: "Nutrient",
  supplement: "Supplement",
  ph_down: "pH down",
  ph_up: "pH up",
  sanitiser: "Sanitiser",
  pest: "Pest & disease",
  medium: "Growing medium",
  other: "Other",
};
const KINDS: Record<EquipmentKind, string> = {
  light: "Light",
  pump: "Pump",
  air_pump: "Air pump",
  fan: "Fan",
  heater: "Heater",
  tool: "Tool",
  other: "Other",
};
const UNITS: Record<ProductUnit, string> = { ml: "ml", l: "L", g: "g", kg: "kg", pcs: "pcs" };
const small = (u: ProductUnit) => (u === "pcs" ? "pcs" : u === "l" || u === "ml" ? "ml" : "g");

/** left_pct is null only for a product with no container (damaged data): nothing is said about what's left. */
type Left = { left_pct: number | null; left_pcs: number | null };
const leftPct = (n: number) => `About ${n}% left`;
const leftPcs = (n: number) => `About ${n} left`;
const leftEmpty = "About empty";
const leftText = (p: Left) =>
  p.left_pcs !== null
    ? leftPcs(p.left_pcs)
    : p.left_pct === null
      ? ""
      : p.left_pct <= 0
        ? leftEmpty
        : leftPct(p.left_pct);
// Mid-sentence ("5 L · about 70% left") the same words start lower case.
const leftInline = (p: Left) =>
  p.left_pcs !== null
    ? `about ${p.left_pcs} left`
    : p.left_pct === null
      ? ""
      : p.left_pct <= 0
        ? "about empty"
        : `about ${p.left_pct}% left`;

export const gear = {
  gear: {
    shelf: {
      tabs: { rooms: "Rooms", shelf: "Shelf" },
      add: "Add product",
      empty: "Bottles, bags and media you use. Add one to log what you use and get doses worked out.",
      finished: (n: number) => `Finished (${n})`,
      hideFinished: "Hide finished",
      none: "Nothing on the shelf yet",
      tabsLabel: "Show",
      summary: (n: number) => `${count(n, "product")} on the shelf`,
    },
    roles: ROLES,
    role: ROLE_ONE,
    units: UNITS,
    kinds: KINDS,
    left: {
      pct: leftPct,
      pcs: leftPcs,
      empty: leftEmpty,
      /** "About 70% left", "About 32 left" or "About empty". */
      text: leftText,
      /** In a shelf row: "5 L · about 70% left". */
      row: (size: string | null, p: Left) => [size, leftInline(p)].filter(Boolean).join(" · "),
    },
    product: {
      opened: (day: string, size: string) => `Opened ${day} · ${size}`,
      size: (n: number, u: ProductUnit) => `${n} ${UNITS[u]}`,
      dose: "Dose",
      perLitre: (n: number, u: ProductUnit) => `${n} ${small(u)} per litre`,
      stageDose: (stage: string, n: number, u: ProductUnit) => `${STAGES[stage] ?? stage} ${n} ${small(u)}/L`,
      noDose: "No dose set",
      openedNew: "Opened a new one",
      openedOn: "Opened on",
      containerSize: "Size",
      save: "Save",
      recentUses: "Recent uses",
      noUses: "Not used yet",
      removeUse: (amount: string, where: string) => `Remove ${amount} on ${where}`,
      removeUseTitle: "Remove this use",
      removeUseAsk: (amount: string, where: string) =>
        `Remove ${amount} on ${where}? It counts as not used, and leaves the log it was on.`,
      removeUseConfirm: "Remove",
      bottles: "Bottles",
      openOne: "open",
      menu: "Product actions",
      logWords: { treatment: "Treatment", setup: "New system", sowing: "Sowing", other: "" },
      notes: "Notes",
      back: "Shelf",
      bottleLine: (size: string, day: string) => `${size} bottle, opened ${day}. A guess from what you logged.`,
      menuEdit: "Edit",
      finish: "Finished, none left",
      restore: "Back on the shelf",
      delete: "Delete product",
      deleteAsk: (name: string) => `Delete ${name}? This can't be undone.`,
      deleteConfirm: "Delete",
      finishedNote: "Finished",
    },
    form: {
      addTitle: "Add product",
      editTitle: "Edit product",
      name: "Name",
      role: "What it is",
      size: "Container size",
      unit: "Unit",
      doseOptional: "Dose per litre",
      stageDose: "Different dose per stage",
      perLitre: (small: string) => `${small} per litre`,
      stageLabel: (stage: string, small: string) => `${stage} (${small} per litre)`,
      addStage: "Add a stage",
      removeStage: "Remove",
      notes: "Notes",
      save: "Save",
    },
    equipment: {
      editTitle: "Edit equipment",
      none: "No equipment yet",
      line: (name: string, kind: string, power: string) => [name, kind, power].filter(Boolean).join(" · "),
      watts: (w: number) => `${w} W`,
      usedWatts: (w: number) => `≈ ${Math.round(w * 10) / 10} W`,
      probe: (c: number, ago: string) => `${c} °C ${ago}`,
      hours: (h: number) => `${h} h/day`,
      noPower: "No power",
      onRack: (rack: string) => `on ${rack}`,
      reachWords: {
        wholeRoom: "Whole room",
        nothing: "Reaches nothing yet",
        beside: (n: number) => `${n} beside`,
      },
      alsoOver: (names: string[]) => `also over ${names.join(", ")}`,
      total: (n: number, w: number) => `${count(n, "device")} · ${w} W`,
      stopped: (n: number) => `Stopped using (${n})`,
      name: "Name",
      kind: "What it is",
      wattsField: "Watts",
      hoursField: "Hours per day",
      wattsBad: "More than 0, or leave it empty",
      hoursBad: "More than 0 and at most 24, or leave it empty",
      room: "Room",
      rack: "Rack",
      noRack: "Not on a rack",
      reachField: "What it reaches",
      reachWhole: "The whole room",
      reachPicked: "Picked places",
      wholeRoomNote: (room: string) => `Everything in ${room}, now and later.`,
      singles: "Single pots and trays",
      singlesCount: (n: number) => (n === 0 ? "none extra" : `${n} picked`),
      throughArea: (name: string) => `${name} · all ticked through the area`,
      noLongerHere: "No longer here",
      beside: "Beside the light, not under it",
      besideNone: "It reaches nothing yet",
      servesNone: "Nothing in this room to serve yet",
      since: "In use since",
      notes: "Notes",
      powerFold: "How its power is counted",
      more: "More",
      moreSummary: "Price · notes",
      moreSummaryLight: "Beside · price · notes",
      powerFixed: "Power: watts × hours",
      powerNone: "Doesn't use power",
      save: "Save",
      addConfirm: "Add",
      stop: "Stopped using it",
      restore: "Using it again",
      delete: "Delete",
      deleteAsk: (name: string, readings = 0) =>
        `Delete ${name}? This can't be undone.${readings === 0 ? "" : ` Its ${readings} ${readings === 1 ? "reading goes" : "readings go"} too.`}`,
      deleteConfirm: "Delete equipment",
      card: "Equipment",
      add: "Add equipment",
      level: {
        title: "Level and schedule",
        notSet: "Not set",
        dim: "Dim level",
        speed: "Speed",
        speedOf: "of",
        speedOfHint: "How many speeds it has: 2 to 10, or 100 for a percentage",
        thermostat: "Thermostat set to",
        onAt: "On at",
        offAt: "Off at",
        hours: "Hours a day",
        hoursFromSchedule: (h: number) => `${h} h (from schedule)`,
        setSchedule: "Set on and off times",
        noSchedule: "No schedule",
        pct: (n: number) => `${n} %`,
        speedText: (n: number, m: number) => `Speed ${n} of ${m}`,
        window: (on: string, off: string) => `${on}–${off}`,
        set: (c: number) => `Set ${c} °C`,
        levelBad: "A whole number from 1 to 100",
        speedBad: "A whole number from 1 up to the number of speeds",
        speedOfBad: "2 to 10, or 100",
        speedNeeds: "Give both the speed and how many there are",
        setpointBad: "Between 5 and 45 °C",
        timesEqual: "On and off times can't be the same",
        questionTitle: (watts: number, level: string) => `Is ${watts} W what it uses now, at ${level}?`,
        questionYes: (level: string) => `Yes, at ${level}`,
        questionYesHint: (full: number) => `Full power becomes ${full} W. Cost stays the same.`,
        questionNo: (watts: number) => `No, ${watts} W is full power`,
        questionNoHint: (used: number, level: string) => `It will use ${used} W at ${level}.`,
        costNote: (w: number, h: number, kwh: number) =>
          `Cost: ${w} W × ${h} h = ${kwh} kWh a day. A change starts a new cost period; past months keep what they were.`,
      },
      measured: {
        link: "I measured it",
        field: "Measured watts",
        hint: "From a plug meter, at the level it is at now",
        bad: "More than 0",
        line: (w: number, at: string | null) => (at ? `Measured ${w} W at ${at}` : `Measured ${w} W`),
        preview: (w: number, at: string) => `About ${w} W at ${at}. Costs use this instead of the estimate.`,
        previewPlain: "Costs use this instead of the estimate.",
        again: "Measure again",
        done: "Done",
      },
    },
    page: {
      now: "Now",
      readings: "Readings",
      thisMonth: "This month",
      reaches: "Reaches",
      level: "Dim level",
      speed: "Speed",
      schedule: "Schedule",
      setTo: "Thermostat set to",
      uses: "Uses",
      usesLine: (w: number) => `≈ ${Math.round(w * 10) / 10} W`,
      scheduleLine: (on: string, off: string, h: number) => `${on}–${off} · ${h} h`,
      logProbe: "Log",
      noProbe: "No readings yet",
      perDay: (kwh: number) => `${kwh} kWh a day`,
      soFar: (kwh: number, money: string) => `About ${kwh} kWh so far. Cost ${money}.`,
      back: "Rooms",
    },
    affects: {
      title: "What affects it",
      wholeRoom: "Whole room",
      beside: "Beside",
      none: "Nothing reaches it yet",
    },
    used: {
      title: "What you used",
      addLine: "+ Add what you used",
      addProduct: "Add product",
      everythingElse: (n: number) => `Everything else (${n})`,
      nothing: "Nothing this time",
      remove: "Remove",
      amount: (name: string) => `${name} amount`,
      amountBad: "More than 0",
      product: "Product",
      lastTimeOn: (where: string, amount: string) => `Last time on this ${where}: ${amount}`,
      same: "Same as last time.",
      dose: (l: number, stage: string | null, per?: string) =>
        `Dose × ${l} L${stage ? `, ${(STAGES[stage] ?? stage).toLowerCase()}` : ""}${per ? `: ${per}` : ""}`,
      litres: "Litres",
      save: "Save",
      saved: "Saved what you used",
      justNow: "just now",
      none: "None",
      others: "Everything else",
      where: { system: "system", vessel: "vessel", plant: "plant", batch: "batch", equipment: "tool" },
      usedLine: (items: { product_name: string; amount: number; unit: string }[]) =>
        items.map((i) => `${i.product_name} ${i.amount} ${i.unit}`).join(" · "),
    },
  },
} as const;
