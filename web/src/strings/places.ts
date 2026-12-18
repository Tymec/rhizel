import { count } from "./count";
import { STAGES } from "./stages";

export const places = {
  places: {
    addRoom: "Add room",
    roomName: "Room name",
    noRooms: "No rooms yet. Add the first one.",
    search: "Search spaces",
    noMatch: (q: string) => `Nothing in Spaces matches "${q}".`,
    systemsCount: (n: number) => (n === 1 ? "1 system" : `${n} systems`),
    status: { ok: "All good", leakTest: "Needs a leak test", staleLeakTest: "Leak test is out of date" },
    noReadings: "No readings yet",
    litres: (l: number) => `${l} L`,
    /** Display-only plants are counted apart: "2 plants · 1 display". */
    plantCount: (n: number, display = 0) => {
      const main = n === 1 ? "1 plant" : `${n} plants`;
      if (!display) return main;
      return n ? `${main} · ${display} display` : `${display} display`;
    },
    racks: "Racks",
    addRack: "Add rack",
    rackName: "Rack name",
    freeStanding: "Free-standing",
    addSystem: "Add system",
    noSystems: "No systems yet.",
    emptyRack: "Nothing in this rack yet.",
    deleteRoom: "Delete room",
    deleteRoomAsk: (name: string) => `Delete “${name}”? This can't be undone.`,
    deleteRoomConfirm: "Delete for good",
    deleteRoomBlocked:
      "Only an empty room can be deleted. Move its systems and vessels to another room first (Edit on each one), and move its equipment to another room or delete it.",
    vessels: "Propagation",
    saveRoom: "Save",
    /** `pots` are the soil pots among `systems`: named as pots, not systems. */
    summary: (rooms: number, systems: number, vessels: number, plants: number, pots = 0) =>
      [
        count(rooms, "room"),
        pots > 0 && count(pots, "pot"),
        systems - pots > 0 && count(systems - pots, "system"),
        count(vessels, "vessel"),
        count(plants, "plant"),
      ]
        .filter(Boolean)
        .join(" · "),
    summaryShort: (rooms: number, plants: number) => `${count(rooms, "room")} · ${count(plants, "plant")}`,
    roomMeta: (systems: number, vessels: number, plants: number, areas = 0, pots = 0) =>
      [
        areas && count(areas, "area"),
        pots > 0 && count(pots, "pot"),
        systems - pots > 0 && count(systems - pots, "system"),
        vessels && count(vessels, "vessel"),
        plants && count(plants, "plant"),
      ]
        .filter(Boolean)
        .join(" · ") || "Empty",
    emptyRoom: "Nothing here yet. Add a system (tote, tower, pot) or a propagation vessel.",
    vesselTag: "Vessel",
    vesselCount: (plants: number, batches: number, display = 0) =>
      [
        plants && count(plants, "plant"),
        display && `${display} display`,
        batches && count(batches, "seed batch", "seed batches"),
      ]
        .filter(Boolean)
        .join(" · ") || "Empty",
  },
  systemTypes: {
    dwc: "DWC bucket / box",
    rdwc: "RDWC",
    nft: "NFT channels",
    tower: "Grow tower",
    kratky: "Kratky (passive)",
    hydroculture: "Hydroculture pot (LECA / pon)",
    soil_pot: "Soil pot",
    water_culture: "Plant in water",
  } as Record<string, string>,
  statuses: {
    commissioning: "Commissioning",
    active: "Active",
    retired: "Retired",
  } as Record<string, string>,
  waterRisk: {
    label: "Water risk",
    levels: { none: "None", static: "Standing water", active: "Moving water" } as Record<string, string>,
    startsAs: (status: string) => `Starts as: ${status}`,
  },
  system: {
    menu: "System actions",
    newTitle: "New system",
    type: "Type",
    name: "Name",
    room: "Room",
    rack: "Rack",
    noRack: "Not in a rack",
    notes: "Notes",
    sites: "Sites",
    spots: "Spots",
    edit: "Edit",
    unknownRoom: "Pick a room first.",
    putHere: "Put a plant here",
    loosePlants: "Plants without a place",
    noLoosePlants: "Every plant already has a place.",
    newPlantHere: "New plant here",
  },
  container: {
    title: "Container",
    shape: "Shape",
    shapes: { round: "Round", round_tapered: "Round, tapered", rect: "Rectangular" } as Record<string, string>,
    topD: "Top diameter (mm)",
    bottomD: "Bottom diameter (mm)",
    length: "Length (mm)",
    width: "Width (mm)",
    height: "Height (mm)",
    waterVolume: "Water volume (L)",
    potSize: "Pot size (L)",
    potSizeHint: "Pot size doesn't change the water-risk level.",
  },
  layout: {
    title: "Layout",
    type: "Layout",
    types: { single: "Single plant", grid: "Grid of net pots" } as Record<string, string>,
    rows: "Rows",
    cols: "Columns",
    pitch: "Pitch (mm)",
    pot: "Net pot (mm)",
    margin: "Margin (mm)",
    preview: "Spot preview",
    fixToPreview: "Fix layout fit errors to preview spots.",
    change: "Change layout",
    unnamedSpot: "a spot",
    confirmRemoval: (spots: string[]) => `These spots will be removed (kept in history): ${spots.join(", ")}`,
    confirm: "Confirm layout change",
    noRemoval: "No spots will be removed.",
  },
  leakTest: {
    title: "Leak test",
    instructions: "Fill to MAX, leave 48 h over dry paper towels, then confirm.",
    ownAlarm: "Own battery water alarm in place",
    markPassed: "Mark leak test passed",
    staleWarning: "Leak test is from before the container change: re-test recommended",
    lastPassed: (date: string) => `Last passed ${date}`,
  },
  risk: {
    treatHigher: "Treat as higher risk",
    treatHigherHint:
      "Use this for a pot or vase that could still spill a lot of water. It needs a leak test before it's active.",
    clearOverride: "Back to the computed risk level",
  },
  retire: {
    action: "Retire system",
    confirm: "Retire it? Its sites and history are kept.",
    yes: "Yes, retire",
  },
  species: {
    icon: "Icon",
    icons: {
      pepper: "Peppers and chilies",
      tomato: "Tomatoes",
      berry: "Berries",
      herb: "Herbs",
      leafy: "Leafy greens",
      cactus: "Cacti and succulents",
      foliage: "Foliage and houseplants",
      flower: "Flowers",
      seedling: "Other",
    },
    add: "Add kind",
    builtin: "built-in",
    edited: "edited",
    commonName: "Name",
    latinName: "Latin name",
    seedLife: "Seed life (years)",
    seedLifeHint: "How long seeds keep; flags “Sow soon” in the last 6 months.",
    harvest: "Grown for harvest",
    harvestHint: "Unticked, its plants have no Harvest button.",
    kind: "Grows in",
    kinds: { hydro: "Water", soil: "Soil", both: "Both" } as Record<string, string>,
    stages: "Stages",
    profiles: "Care profile",
    profileFor: (key: string) => (key === "default" ? "All stages (default)" : (STAGES[key] ?? key)),
    metrics: {
      ph: "pH",
      ec: "EC (mS/cm)",
      water_c: "Water temp (°C)",
      water_every_days: "Water every (days)",
      humidity_pct: "Humidity (%)",
      lux: "Light (lx)",
      dli: "Daily light (mol/day)",
    } as Record<string, string>,
    fertilizeEvery: "Feed every (days)",
    dryAt: "Dry at (%)",
    light: "Light",
    lights: { low: "Low", medium: "Medium", bright_indirect: "Bright, indirect", direct: "Direct sun" } as Record<
      string,
      string
    >,
    notes: "Notes",
    min: "min",
    max: "max",
    none: "—",
    pickExisting: (name: string) => `Use ${name}`,
  },
} as const;
