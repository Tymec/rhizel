import { count } from "./count";

const things = (n: number) => count(n, "thing");

export const areas = {
  areas: {
    kinds: { shelf: "Shelf", table: "Table", windowsill: "Windowsill", floor: "Floor", other: "Other" },
    field: "Area",
    name: "Name",
    namePlaceholder: "e.g. Top shelf",
    kind: "Kind",
    addTitle: "Add area",
    editTitle: "Edit area",
    add: "Add",
    edit: "Edit",
    delete: "Delete area",
    deleteAsk: (name: string) => `Delete ${name}?`,
    deleteBody: (n: number, room: string, lights: boolean) =>
      n === 0
        ? "Nothing stands there now."
        : `Its ${things(n)} ${n === 1 ? "stays" : "stay"} in ${room}.${lights ? " Lights set on it keep lighting them." : ""}`,
    deleteConfirm: "Delete",
    things,
    notInArea: "Not in an area",
    noArea: "No area",
    newAreaOption: "New area…",
    newArea: "New area",
    emptyArea: "Nothing stands here yet.",
    selectAll: "Select all",
    pickHint: "Tick what you want to move",
    selected: (n: number) => `${n} selected`,
    move: "Move",
    moveTitle: (n: number) => (n === 1 ? "Move 1 thing" : `Move ${n} things`),
    moved: (n: number, area: string | null) =>
      area ? `Moved ${things(n)} to ${area}` : `Took ${things(n)} out of areas`,
    follows: (n: number) => `${things(n)} · follows what stands there`,
  },
  roomPage: {
    add: "Add",
    addTitle: "Add to this room",
    addArea: "Area",
    addAreaSub: "A shelf, a windowsill…",
    addSystem: "System",
    addVessel: "Vessel",
    addRack: "Rack",
    addEquipment: "Equipment",
    actions: "Room actions",
    moveThings: "Move things to an area",
    editRoom: "Edit room",
    about: "About this room",
    equipment: "Equipment",
    money: "Money",
    racks: "Racks",
    moneyMonth: (amount: string) => `${amount} this month`,
    devices: (n: number, w: number) => `${count(n, "device")} · ${w} W`,
    emptyTitle: "Nothing here yet",
    emptyBody: "Add the first pot, tray or system that stands in this room. Areas and equipment can come later.",
    emptyAdd: "Add a pot or system",
    stopped: (n: number) => `Stopped using (${n})`,
  },
};
