import { count } from "./count";

export const wishes = {
  wishes: {
    tab: "Wishlist",
    add: "Add wish",
    editTitle: "Edit wish",
    save: "Save wish",
    summary: (wishes: number, ready: number) => `${count(wishes, "wish", "wishes")} · ${ready} ready`,
    ready: "Ready",
    waiting: "Waiting",
    got: "Got",
    showGot: (n: number) => `Show got (${n})`,
    hideGot: "Hide got",
    none: "Nothing on the wishlist. Add plants or seeds you'd like to get.",
    /** The form as a row word. */
    kinds: { seeds: "Seeds", plant: "Plant", cutting: "Cutting" },
    /** The form as a choice in "I want". */
    forms: { seeds: "Seeds", plant: "A plant", cutting: "A cutting" },
    gotOn: (day: string) => `got ${day}`,
    nowPacket: "now a packet",
    nowPlant: "now a plant",
    gotLine: (day: string) => `Got on ${day}`,
    gotPacket: (name: string) => `${name} packet`,
    gotPlant: (name: string) => `${name} plant`,
    notInSpecies: "· not in species yet",
    /** The main action on an open wish: what it becomes. */
    gotIt: { seeds: "Add as seed packet", plant: "Add as plant", cutting: "Add as plant" },
    edit: "Edit",
    remove: "Remove",
    removeAsk: (name: string) => `Remove “${name}” from the wishlist?`,
    removeConfirm: "Remove wish",
    openLink: "Open link",
    putBack: "Put back on the list",
    fromWish: (name: string) => `From your wish: ${name}`,
    youWrote: (text: string) => `You wrote ${text}, which isn't in your species yet.`,
    addAsSpecies: (text: string) => `Add “${text}” as a new species`,
    savingMoves: "Saving moves the wish to Got.",
    /** A packet or plant form opened from a wish that's already got. */
    alreadyGotLead: "Already got — ",
    isNowPacket: (name: string) => `${name} is now a packet`,
    isNowPlant: (name: string) => `${name} is now a plant`,
    alreadyGot: "This wish is already got.",
    /** Labels in a wish's sheet: the values are there, so nothing says "(optional)". */
    details: { from: "From", species: "Species", source: "Where to get it", notes: "Notes" },
    fields: {
      species: "Species",
      speciesHint: "Pick one from your species, or just type a name.",
      cultivar: "Cultivar (optional)",
      form: "I want",
      source: "Where to get it (optional)",
      from: "From (optional)",
      addFrom: "Add a month",
      removeMonth: "Remove month",
      link: "Link (optional)",
      notes: "Notes (optional)",
    },
  },
} as const;
