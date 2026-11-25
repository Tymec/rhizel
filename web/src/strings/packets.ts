import { count } from "./count";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** "March 2025" from a YYYY-MM-DD date. */
export const monthYear = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

export const packets = {
  packets: {
    tabs: { vessels: "Vessels", seeds: "Seeds" },
    tabsLabel: "Show",
    addPacket: "Add packet",
    addTitle: "Add seed packet",
    editTitle: "Edit packet",
    none: "No seed packets yet. Add the ones in your drawer.",
    showUsedUp: "Show used up",
    hideUsedUp: "Hide used up",
    usedUpGroup: "Used up",
    summary: (packets: number, soon: number) =>
      [count(packets, "packet"), ...(soon ? [`${soon} to sow soon`] : [])].join(" · "),
    sowSoon: "Sow soon",
    old: "Old",
    left: (n: number) => `${n} left`,
    about: (n: number) => `about ${n}`,
    used: (n: number) => `${n} used`,
    notSown: "Not sown from yet",
    usedUp: "Used up",
    packed: (d: string) => `packed ${d.slice(0, 4)}`,
    bought: (d: string) => `bought ${d.slice(0, 4)}`,
    rate: (r: number) => `${Math.round(r * 100)}% came up`,
    fields: {
      species: "Species",
      cultivar: "Cultivar",
      source: "Where from",
      packed: "Packed",
      bought: "Bought",
      addPacked: "Add packed date",
      addBought: "Add bought date",
      remove: "Remove",
      howMany: "How many seeds?",
      countExact: "Seeds in the packet",
      countApprox: "About how many",
      notes: "Notes",
    },
    kinds: { exact: "Exact", approx: "About", unknown: "Don’t know" },
    kindHint: "Exact counts go down as you sow. “About” is only a note: the packet counts what you used.",
    save: "Save packet",
    saveCompact: "Add and use this packet",
    sow: "Sow from this packet",
    sownFrom: "Sown from it",
    details: "Details",
    edit: "Edit",
    addPhoto: "Add photo",
    useUp: "Mark used up",
    restore: "Back in use",
    delete: "Delete packet",
    deleteAsk: (name: string) => `Delete the seed packet “${name}”? This can't be undone.`,
    deleteConfirm: "Delete",
    linkedLater: "linked later",
    cameUp: (batches: number) => `came up · ${count(batches, "batch", "batches")}`,
    usedIn: (used: number, batches: number) => `${used} used in ${count(batches, "batch", "batches")}`,
    keeps: (until: string) => `keeps well until about ${monthYear(until)}`,
    ageLine: (from: { packed_on: string | null; bought_on: string | null }) =>
      from.packed_on
        ? `Packed ${monthYear(from.packed_on)}`
        : from.bought_on
          ? `Bought ${monthYear(from.bought_on)}`
          : "",
    oldLine: "Old: may come up poorly",
    sowSoonLine: "Sow soon",
    seedLife: "Seed life",
    years: (n: number) => count(n, "year"),
    noDate: "No date",
  },
} as const;
