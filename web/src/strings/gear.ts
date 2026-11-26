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
  other: "Other",
};
const UNITS: Record<ProductUnit, string> = { ml: "ml", l: "l", g: "g", kg: "kg", pcs: "pcs" };
const small = (u: ProductUnit) => (u === "pcs" ? "pcs" : u === "l" || u === "ml" ? "ml" : "g");
const lineName = (u: ProductUnit) => (u === "pcs" ? "pieces" : UNITS[u]);

type Left = { left_pct: number; left_pcs: number | null };
const leftPct = (n: number) => `About ${n}% left`;
const leftPcs = (n: number) => `About ${n} left`;
const leftEmpty = "About empty";
const leftText = (p: Left) =>
  p.left_pcs !== null ? leftPcs(p.left_pcs) : p.left_pct <= 0 ? leftEmpty : leftPct(p.left_pct);
// Mid-sentence ("5 l · about 70% left") the same words start lower case.
const leftInline = (p: Left) =>
  p.left_pcs !== null ? `about ${p.left_pcs} left` : p.left_pct <= 0 ? "about empty" : `about ${p.left_pct}% left`;

export const gear = {
  gear: {
    shelf: {
      tab: "Shelf",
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
    unitName: lineName,
    kinds: KINDS,
    left: {
      pct: leftPct,
      pcs: leftPcs,
      empty: leftEmpty,
      /** "About 70% left", "About 32 left" or "About empty". */
      text: leftText,
      /** In a shelf row: "5 l · about 70% left". */
      row: (size: string, p: Left) => `${size} · ${leftInline(p)}`,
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
      deleteUnused: "Only products nobody has used can be deleted.",
      finishedNote: "Finished",
      use: (day: string, where: string, amount: string, log?: string) =>
        [day, [log, where].filter(Boolean).join(" · "), amount].filter(Boolean).join(" · "),
    },
    form: {
      addTitle: "Add product",
      editTitle: "Edit product",
      name: "Name",
      role: "What it is",
      size: "Container size",
      unit: "Unit",
      doseOptional: "Dose per litre (optional)",
      stageDose: "Different dose per stage",
      perLitre: (small: string) => `${small} per litre`,
      stageLabel: (stage: string, small: string) => `${stage} (${small} per litre)`,
      addStage: "Add a stage",
      removeStage: "Remove",
      notes: "Notes",
      save: "Save product",
    },
    equipment: {
      title: "Equipment",
      add: "Add equipment",
      addTitle: "Add equipment",
      editTitle: "Edit equipment",
      none: "No equipment yet",
      line: (name: string, kind: string, power: string) => [name, kind, power].filter(Boolean).join(" · "),
      watts: (w: number) => `${w} W`,
      hours: (h: number) => `${h} h/day`,
      noPower: "No power",
      serves: (names: string[]) => names.join(", "),
      onRack: (rack: string) => `on ${rack}`,
      wholeRoom: "the whole room",
      alsoOver: (names: string[]) => `also over ${names.join(", ")}`,
      total: (n: number, w: number) => `${count(n, "thing")} · ${w} W`,
      stopped: (n: number) => `Stopped using (${n})`,
      hideStopped: "Hide stopped",
      name: "Name",
      kind: "What it is",
      wattsField: "Watts",
      hoursField: "Hours per day",
      rack: "Rack (optional)",
      noRack: "Not on a rack",
      servesField: "What it serves",
      servesNone: "Nothing in this room to serve yet",
      since: "In use since",
      notes: "Notes",
      powerFold: "How its power is counted",
      powerFixed: "Power: watts × hours",
      powerNone: "Doesn't use power",
      save: "Save equipment",
      stop: "Stopped using it",
      restore: "Using it again",
      delete: "Delete equipment",
      deleteAsk: (name: string) => `Delete ${name}? This can't be undone.`,
      deleteConfirm: "Delete",
      card: "Equipment",
      cardAdd: "Add equipment",
    },
    used: {
      title: "What you used",
      addLine: "+ Add what you used",
      addProduct: "Add product",
      everythingElse: (n: number) => `Everything else (${n})`,
      nothing: "Nothing this time",
      remove: "Remove",
      amount: (name: string) => `${name} amount`,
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
      where: { system: "system", vessel: "vessel", plant: "plant", batch: "batch" },
      usedLine: (items: { product_name: string; amount: number; unit: string }[]) =>
        items.map((i) => `${i.product_name} ${i.amount} ${i.unit}`).join(" · "),
    },
  },
} as const;
